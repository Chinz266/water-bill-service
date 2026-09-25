import { Injectable, UnprocessableEntityException } from '@nestjs/common';
import { MemberEntity } from 'src/entity/member.entity';
import { MeterReadingEntity } from 'src/entity/meter-reading.entity';
import { BillEntity } from 'src/entity/bill.entity';
import { AccountMemberEntity } from 'src/entity/account-member.entity';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { MemberRemoveDto } from 'src/dto/member-remove.dto';
import { CreateMemberDto } from 'src/dto/member-create.dto';
import { RegisterMemberOnsiteDto } from 'src/dto/member-onsite.dto';
import { UpdateInitialReadingDto } from 'src/dto/update-initial-reading.dto';
import { MeterPhotoService } from './meter-photo.service';
import { ReadingLogsService } from './reading-logs.service';

@Injectable()
export class MemberService {
  constructor(
    @InjectRepository(MemberEntity)
    private memberRepository: Repository<MemberEntity>,
    @InjectRepository(MeterReadingEntity)
    private meterReadingRepository: Repository<MeterReadingEntity>,
    private readonly meterPhotoService: MeterPhotoService,
    private readonly readingLogsService: ReadingLogsService,
  ) {}

  findAll(villagesId: number): Promise<MemberEntity[]> {
    return this.memberRepository.find({ where: { villages_id: villagesId } });
  }

  // ดึงข้อมูลสมาชิกตาม ID
  findOne(id: number): Promise<MemberEntity | null> {
    return this.memberRepository.findOneBy({ id });
  }

  /**
   * พิกัดต้องอยู่ในช่วงที่ถูกต้องก่อนลงฐานข้อมูล
   *
   * คอลัมน์เป็น decimal ที่มีที่ให้พอดีกับช่วงจริง (lat ±90, lng ±180)
   * ค่าที่เกินช่วง — พิมพ์ผิด หรือสลับ lat/lng กัน ซึ่งเกิดบ่อยมาก —
   * จะทำให้ MySQL โยน error 1264 ออกมาเป็น 500 ที่ผู้ใช้อ่านไม่รู้เรื่อง
   * ตรวจซ้ำใน service เพื่อครอบคลุมการเรียกตรงและ DTO ที่ยังไม่มีกฎตรวจพิกัด
   */
  private assertCoordinates(
    latitude?: number | null,
    longitude?: number | null,
  ): void {
    const check = (
      value: number | null | undefined,
      label: string,
      limit: number,
    ) => {
      if (value === undefined || value === null || (value as unknown) === '') {
        return;
      }
      const num = Number(value);
      if (!Number.isFinite(num) || Math.abs(num) > limit) {
        throw new UnprocessableEntityException(
          `${label}ต้องเป็นตัวเลขระหว่าง -${limit} ถึง ${limit} ครับ`,
        );
      }
    };

    check(latitude, 'ละติจูด', 90);
    check(longitude, 'ลองจิจูด', 180);
  }

  /**
   * ตรวจ "กลุ่มมิเตอร์ + ตำแหน่งในกลุ่ม" ก่อนลงฐานข้อมูล
   *
   * ═══ ทำไมต้องดักที่ชั้นนี้ ═══
   *
   * DB มี UNIQUE (cluster_group_id, sequence_index) กันตำแหน่งซ้ำอยู่แล้ว แต่มันเด้ง
   * ออกมาเป็น ER_DUP_ENTRY ที่กลายเป็น 500 บนหน้าจอ ซึ่งคนกรอกอ่านไม่รู้เรื่องและ
   * ไม่รู้ว่าไปชนกับบ้านหลังไหน — ต้องบอกให้ตรงว่าตำแหน่งนั้นเป็นของใครอยู่
   *
   * ═══ ทำไมต้องกรอกครบคู่ ═══
   *
   * มีกลุ่มแต่ไม่มีตำแหน่ง = อยู่ในกลุ่มที่ GPS แยกไม่ออก แล้วไม่มีอะไรมาแทน
   * ซึ่งแย่กว่าไม่ประกาศกลุ่มเลย เพราะ ScanBatchService จะปิดการใช้พิกัดให้ทันที
   * ที่เห็น cluster_group_id แล้วบอกให้ "ไล่จดตามลำดับ" ที่ไม่มีอยู่จริง
   *
   * มีตำแหน่งแต่ไม่มีกลุ่ม = ตัวเลขที่ไม่มีความหมาย ไม่มีใครอ่าน
   */
  /**
   * แปลงค่าที่หน้าเว็บส่งมาให้เป็นรูปที่ฐานข้อมูลต้องการ
   *
   * ช่องว่างจากฟอร์มมาเป็น `''` ไม่ใช่ `null` ซึ่งเป็นคนละเรื่องกันในคอลัมน์นี้:
   * `''` เป็นค่าที่มีจริง จึงไปติด UNIQUE (cluster_group_id, sequence_index) กับ
   * บ้านเดี่ยวหลังอื่นที่ส่ง `''` มาเหมือนกัน ส่วน NULL ซ้ำกันได้ไม่จำกัดใน MySQL
   */
  private static normalizeCluster(
    cluster_group_id: string | null | undefined,
    sequence_index: number | null | undefined,
  ): { cluster_group_id: string | null; sequence_index: number | null } {
    const group =
      typeof cluster_group_id === 'string' && cluster_group_id.trim() !== ''
        ? cluster_group_id.trim()
        : null;

    // ไม่มีกลุ่ม = ตำแหน่งไม่มีความหมาย ล้างทิ้งพร้อมกันเสมอ
    if (group === null) return { cluster_group_id: null, sequence_index: null };

    const sequence = Number(sequence_index);
    return {
      cluster_group_id: group,
      sequence_index:
        Number.isInteger(sequence) && sequence > 0 ? sequence : null,
    };
  }

  private async assertClusterPosition(
    cluster_group_id: string | null | undefined,
    sequence_index: number | null | undefined,
    selfId?: number,
    villagesId?: number,
  ): Promise<void> {
    const group =
      typeof cluster_group_id === 'string' && cluster_group_id.trim() !== ''
        ? cluster_group_id.trim()
        : null;

    const hasSequence =
      sequence_index !== null &&
      sequence_index !== undefined &&
      `${sequence_index}` !== '';
    const sequence = hasSequence ? Number(sequence_index) : null;

    if (group === null && sequence === null) return; // บ้านเดี่ยว — ปกติที่สุด

    if (group === null) {
      throw new UnprocessableEntityException(
        'กรอกตำแหน่งในกลุ่มแล้วแต่ยังไม่ได้ระบุกลุ่มมิเตอร์ — ' +
          'ตำแหน่งมีความหมายเฉพาะเมื่อรู้ว่าอยู่กลุ่มไหนครับ',
      );
    }

    if (sequence === null) {
      throw new UnprocessableEntityException(
        `บ้านหลังนี้อยู่กลุ่มมิเตอร์ ${group} แต่ยังไม่ได้ระบุตำแหน่งในกลุ่ม — ` +
          'มิเตอร์ที่ติดกันใช้พิกัดแยกไม่ได้ ระบบจึงต้องพึ่งลำดับตำแหน่งเท่านั้นครับ',
      );
    }

    if (!Number.isInteger(sequence) || sequence < 1) {
      throw new UnprocessableEntityException(
        'ตำแหน่งในกลุ่มต้องเป็นจำนวนเต็มตั้งแต่ 1 ขึ้นไป (1 = ตัวซ้ายสุดเมื่อหันหน้าเข้าหากำแพง) ครับ',
      );
    }

    const taken = await this.memberRepository.findOneBy({
      cluster_group_id: group,
      sequence_index: sequence,
      villages_id: villagesId,
    });

    if (taken && taken.id !== selfId) {
      throw new UnprocessableEntityException(
        `ตำแหน่งที่ ${sequence} ของกลุ่ม ${group} เป็นของบ้านเลขที่ ${taken.house_no} อยู่แล้ว — ` +
          'ตำแหน่งซ้ำกันแปลว่าลำดับกำกวม ซึ่งทำให้ไม่เหลืออะไรแยกมิเตอร์สองตัวนี้เลยครับ',
      );
    }
  }

  // สร้างสมาชิกใหม่
  async create(userData: CreateMemberDto): Promise<MemberEntity> {
    let newMember = new MemberEntity();

    this.assertCoordinates(userData.latitude, userData.longitude);
    await this.assertClusterPosition(
      userData.cluster_group_id,
      userData.sequence_index,
      undefined,
      userData.villages_id,
    );

    // 🌟 กันซ้ำที่ "บ้านเลขที่" อย่างเดียว เพราะ 1 บ้าน = 1 มิเตอร์ = 1 บิล
    //    ไม่กันชื่อ/เบอร์ซ้ำ เพราะในหมู่บ้านมีคนชื่อ-นามสกุลเหมือนกัน (ญาติกัน)
    //    และหลายบ้านใช้เบอร์ติดต่อเดียวกันได้ (คนเดียวดูแลหลายหลัง)
    if (userData.house_no && userData.house_no.trim() !== '') {
      const houseNo = userData.house_no.trim();
      const existing = await this.memberRepository.findOneBy({
        house_no: houseNo,
        villages_id: userData.villages_id,
      });
      if (existing) {
        throw new UnprocessableEntityException(
          `บ้านเลขที่ ${houseNo} มีอยู่ในระบบแล้ว`,
        );
      }
    }

    // 1. สร้าง Instance ของ Entity ก่อน
    // 🌟 create_by ห้ามเป็น NULL (คอลัมน์ NOT NULL + ติด FK กับ admin.id)
    //    ถ้าไม่ map ตรงนี้ ค่าจะหล่นหายแล้ว MySQL จะโยน 500 ออกมา
    const { create_by, ...memberData } = userData;
    const memberToSave = this.memberRepository.create({
      ...memberData,
      house_no: memberData.house_no?.trim(),
      ...MemberService.normalizeCluster(
        memberData.cluster_group_id,
        memberData.sequence_index,
      ),
      create_by,
      create_date: new Date(),
    });
    // 2. แล้วค่อยบันทึก
    newMember = await this.memberRepository.save(memberToSave);
    return newMember;
  }

  /**
   * พิกัดที่คลาดเคลื่อนเกินนี้ใช้แยกบ้านไม่ได้อยู่แล้ว — มิเตอร์ห่างกัน 4-20 ม.
   * (ทาวน์โฮมหน้าแคบอยู่ปลายล่างของช่วง ระยะเดินจริงต่อมิเตอร์เฉลี่ย 10-15 ม.)
   *
   * ═══ ทำไมเข้มกว่าตอนจดมิเตอร์ ═══
   *
   * พิกัดจากตรงนี้เป็น "จุดอ้างอิง" ที่ทุกครั้งของการจดในอนาคตจะถูกเทียบเข้าหา
   * ความคลาดเคลื่อนจึงบวกกันสองชั้น: √(อ้างอิง² + ตอนจด²) ตอนจดคลาดได้ถึง 30 ม.
   * ถ้าปล่อยอ้างอิงไว้ที่ 50 จะได้ √(50² + 30²) ≈ 58 ม. ซึ่งเกิน GPS_NEAR_M (50 ม.)
   * ของ ScanBatchService ไปแล้ว แปลว่า band "ใกล้" ไม่การันตีอะไรเลยในเคสแย่สุด
   * ตั้งไว้ 20 จะเหลือ √(20² + 30²) ≈ 36 ม. อยู่ในระยะที่ยังตัดสินได้
   *
   * ยอมเข้มได้เพราะเป็นการวัดครั้งเดียวต่อบ้าน ยืนรอสัญญาณนิ่งได้
   * ต่างจากตอนจดเดือนละครั้งที่ต้องเดินให้ครบทั้งหมู่บ้าน
   */
  private static readonly MAX_ACCEPTABLE_ACCURACY_M = 20;

  /**
   * ลงทะเบียนลูกบ้านแบบยืนอยู่หน้ามิเตอร์ — สร้างทั้งบ้านและการจดครั้งแรกในทรานแซกชันเดียว
   *
   * การจดครั้งแรกที่สร้างขึ้นนี้คือสิ่งที่ BillsService.getPreviousUnit() มองหา
   * เป็นลำดับที่ 2 (source: 'registration') อยู่แล้ว จึงต่อกันได้พอดีโดยไม่ต้องแก้ตรงนั้น
   *
   * เขียนสองตารางในทรานแซกชันเดียว ถ้าล้มกลางทางจะไม่เหลือบ้านที่ไม่มีเลขตั้งต้น
   * ซึ่งเป็นสภาพที่อันตรายกว่าไม่มีบ้านเลย (บิลใบแรกจะคิดจาก 0)
   */
  async registerOnsite(dto: RegisterMemberOnsiteDto): Promise<{
    member: MemberEntity;
    initial_reading: MeterReadingEntity;
  }> {
    this.assertCoordinates(dto.latitude, dto.longitude);

    if (dto.latitude === undefined || dto.longitude === undefined) {
      throw new UnprocessableEntityException(
        'ต้องบันทึกพิกัดขณะยืนอยู่หน้ามิเตอร์ด้วยครับ ไม่งั้นระบบจะจับคู่รูปกับบ้านหลังนี้ไม่ได้',
      );
    }

    // พิกัดที่ห่วยเกินไปรับไว้ก็เป็นภาระ — เก็บไปแล้วจะไปทำให้ค่ามัธยฐานเพี้ยน
    // และหลอกให้ระบบคิดว่ามีพิกัดอ้างอิงทั้งที่ใช้จริงไม่ได้ ให้รอสัญญาณนิ่งแล้วกดใหม่ดีกว่า
    if (
      dto.gps_accuracy_m !== undefined &&
      dto.gps_accuracy_m > MemberService.MAX_ACCEPTABLE_ACCURACY_M
    ) {
      throw new UnprocessableEntityException(
        `สัญญาณ GPS ยังไม่นิ่ง (คลาดเคลื่อน ±${Math.round(dto.gps_accuracy_m)} เมตร) กรุณารอสักครู่แล้วกดบันทึกพิกัดใหม่ครับ — ต้องไม่เกิน ${MemberService.MAX_ACCEPTABLE_ACCURACY_M} เมตร`,
      );
    }

    const initialUnit = Number(dto.initial_meter_unit);
    if (!Number.isInteger(initialUnit) || initialUnit < 0) {
      throw new UnprocessableEntityException(
        'เลขมิเตอร์ตั้งต้นต้องเป็นจำนวนเต็มไม่ติดลบครับ',
      );
    }

    const houseNo = dto.house_no?.trim();
    if (houseNo) {
      const existing = await this.memberRepository.findOneBy({
        house_no: houseNo,
        villages_id: dto.villages_id,
      });
      if (existing) {
        throw new UnprocessableEntityException(
          `บ้านเลขที่ ${houseNo} มีอยู่ในระบบแล้ว`,
        );
      }
    }

    // เขียนไฟล์รูปก่อนเข้าทรานแซกชัน — การเขียนดิสก์ย้อนกลับพร้อม rollback ไม่ได้
    const photoPath = dto.meter_photo
      ? await this.meterPhotoService.save(dto.meter_photo, 0)
      : null;

    try {
      return await this.memberRepository.manager.transaction(
        async (manager) => {
          const now = new Date();

          const member = await manager.save(
            manager.create(MemberEntity, {
              fname: dto.fname,
              lname: dto.lname,
              house_no: houseNo,
              phone: dto.phone,
              latitude: dto.latitude,
              longitude: dto.longitude,
              villages_id: dto.villages_id,
              create_by: dto.create_by,
              create_date: now,
            }),
          );

          const initial_reading = await manager.save(
            manager.create(MeterReadingEntity, {
              reading_date: now,
              meter_unit: initialUnit,
              members_id: member.id,
              create_by: dto.create_by,
              create_date: now,
              latitude: dto.latitude,
              longitude: dto.longitude,
              gps_accuracy_m: dto.gps_accuracy_m ?? null,
              captured_at: now,
              ...(photoPath ? { evidence_photo: photoPath } : {}),
            }),
          );

          return { member, initial_reading };
        },
      );
    } catch (error) {
      // ลงทะเบียนไม่สำเร็จ รูปที่เพิ่งเขียนจึงไม่มีเจ้าของ เก็บกวาดก่อนโยนต่อ
      await this.meterPhotoService.remove(photoPath);
      throw error;
    }
  }

  // อัปเดตข้อมูลสมาชิก
  async update(userData: Partial<MemberEntity>): Promise<MemberEntity> {
    if (!userData.id) {
      throw new UnprocessableEntityException(
        `ต้องระบุ ID ของสมาชิกที่ต้องการแก้ไข`,
      );
    }

    const member = await this.memberRepository.findOneBy({ id: userData.id });
    if (!member) {
      throw new UnprocessableEntityException(
        `ไม่พบสมาชิกที่มี ID: ${userData.id}`,
      );
    }

    this.assertCoordinates(userData.latitude, userData.longitude);

    // ฟิลด์ที่ไม่ได้ส่งมาต้องคงของเดิม ส่วนที่ส่งมาเป็น null คือ "สั่งล้าง" จริง ๆ
    const cluster = MemberService.normalizeCluster(
      'cluster_group_id' in userData
        ? userData.cluster_group_id
        : member.cluster_group_id,
      'sequence_index' in userData
        ? userData.sequence_index
        : member.sequence_index,
    );
    await this.assertClusterPosition(
      cluster.cluster_group_id,
      cluster.sequence_index,
      member.id,
      member.villages_id,
    );

    // 🌟 กันซ้ำที่บ้านเลขที่อย่างเดียว (ยกเว้นตัวเอง) — เหตุผลเดียวกับตอนสร้าง
    const houseNo = (userData.house_no ?? member.house_no)?.trim();
    if (houseNo) {
      const existing = await this.memberRepository.findOneBy({
        house_no: houseNo,
        villages_id: member.villages_id,
      });
      if (existing && existing.id !== member.id) {
        throw new UnprocessableEntityException(
          `บ้านเลขที่ ${houseNo} มีอยู่ในระบบแล้ว`,
        );
      }
    }

    const memberModify = this.memberRepository.merge(member, {
      ...userData,
      house_no: houseNo,
      ...cluster,
      modify_date: new Date(),
    });
    return await this.memberRepository.save(memberModify);
  }

  // ลบข้อมูลสมาชิก (พร้อมประวัติจดมิเตอร์และบิลทั้งหมดของบ้านหลังนี้)
  async remove(userData: MemberRemoveDto): Promise<void> {
    const member = await this.memberRepository.findOneBy({ id: userData.id });
    if (!member) {
      throw new UnprocessableEntityException(
        `ไม่พบสมาชิกที่มี ID: ${userData.id}`,
      );
    }

    // 🌟 ข้อมูลผูกกันเป็นลูกโซ่: บ้าน ← การจดมิเตอร์ ← บิล
    //    ต้องลบจากลูกสุด (บิล) ย้อนขึ้นมา ไม่งั้น MySQL จะกัน FK แล้วโยน 500
    //    ห่อไว้ใน transaction เดียว ถ้าพลาดกลางทางจะ rollback ทั้งหมด ไม่เหลือข้อมูลค้าง
    const readings = await this.meterReadingRepository.findBy({
      members_id: userData.id,
    });
    const readingIds = readings.map((r) => r.id);

    await this.memberRepository.manager.transaction(async (manager) => {
      if (readingIds.length > 0) {
        // 1. ลบบิลที่อ้างถึงการจดมิเตอร์ของบ้านนี้ก่อน
        await manager.delete(BillEntity, { meter_readings_id: In(readingIds) });
        // 2. แล้วลบการจดมิเตอร์
        await manager.delete(MeterReadingEntity, readingIds);
      }
      // 3. ตัดลิงก์บัญชีลูกบ้านที่ผูกกับบ้านนี้ (ถ้ามี) ไม่งั้นจะเหลือลิงก์ขยะชี้ไปบ้านที่หายไปแล้ว
      await manager.delete(AccountMemberEntity, { members_id: userData.id });
      // 4. สุดท้ายลบตัวบ้าน
      await manager.delete(MemberEntity, userData.id);
    });

    // 5. เก็บกวาดไฟล์รูปหลัง commit สำเร็จ — แถวที่อ้างถึงรูปพวกนี้ไม่เหลือแล้ว
    //    ทางลบบิล (BillsService.remove) ลบไฟล์ให้อยู่แล้ว แต่ทางลบบ้านเคยลบแค่แถวในตาราง
    //    รูปมิเตอร์ของบ้านนั้นทุกเดือนจึงค้างบนดิสก์ถาวรโดยไม่มีอะไรอ้างถึงอีกเลย
    //    ลบทีหลังเพราะการลบไฟล์ย้อนกลับพร้อม rollback ไม่ได้ — ถ้าทรานแซกชันล้ม
    //    รูปต้องยังอยู่ครบคู่กับข้อมูลที่ยังไม่ได้ลบ
    for (const reading of readings) {
      await this.meterPhotoService.remove(reading.evidence_photo);
    }
  }

  /**
   * แก้เลขมิเตอร์ตั้งต้นของบ้านที่ลงทะเบียนไปแล้ว
   *
   * ═══ ทำไมต้องมี ═══
   *
   * เลขตั้งต้นคือเส้นเริ่มต้นที่บิลใบแรกเอาไปลบ พิมพ์เกินหนึ่งหลักตอนลงทะเบียน
   * (1250 เป็น 12500) แล้วทุกบิลของบ้านหลังนั้นผิดตามไปตลอด ทางแก้เดิมคือลบบ้านทิ้ง
   * แล้วลงใหม่ ซึ่งพาบิลกับประวัติการจดหายไปด้วยทั้งหมด
   *
   * ═══ ด่านที่ต้องผ่าน ═══
   *
   * เลขใหม่ต้อง **ไม่มากกว่าการจดครั้งถัดไป** — มิเตอร์น้ำไม่เดินถอยหลัง ถ้าปล่อยผ่าน
   * บิลใบแรกจะได้หน่วยติดลบ แล้วยอดเงินติดลบตามไปด้วยโดยที่ไม่มีด่านไหนของการออกบิล
   * จับได้ เพราะด่านพวกนั้นตรวจตอนออกบิล ไม่ได้ตรวจย้อนหลังตอนมีคนมาแก้เส้นเริ่มต้น
   *
   * ⚠️ ตั้งใจไม่คิดยอดบิลใหม่ให้ — บิลที่ออกไปแล้วเป็นเอกสารที่ลูกบ้านถืออยู่ การไปแก้
   *    ยอดเงินย้อนหลังเงียบ ๆ คือสิ่งที่ระบบนี้กันไว้ทั้งระบบ คนแก้ต้องไปแก้บิลทีละใบเอง
   *    ผ่าน PATCH /bills/:id/reading ซึ่งมีด่านและร่องรอยของมันเอง
   */
  async updateInitialReading(
    dto: UpdateInitialReadingDto,
  ): Promise<{ members_id: number; old_unit: number; new_unit: number }> {
    const memberId = Number(dto?.id);
    if (!Number.isInteger(memberId) || memberId <= 0) {
      throw new UnprocessableEntityException(
        'ต้องระบุ ID ของลูกบ้านที่จะแก้ครับ',
      );
    }

    const newUnit = Number(dto?.initial_meter_unit);
    if (!Number.isInteger(newUnit) || newUnit < 0) {
      throw new UnprocessableEntityException(
        'เลขมิเตอร์ตั้งต้นต้องเป็นจำนวนเต็มไม่ติดลบครับ',
      );
    }

    const reason = String(dto?.reason ?? '').trim();
    if (!reason) {
      throw new UnprocessableEntityException(
        'กรุณากรอกเหตุผลที่แก้ครับ — การแก้เลขตั้งต้นกระทบทุกบิลของบ้านหลังนี้',
      );
    }

    const member = await this.memberRepository.findOneBy({ id: memberId });
    if (!member) {
      throw new UnprocessableEntityException(
        `ไม่พบลูกบ้านที่มี ID: ${memberId}`,
      );
    }

    // การจดครั้งแรกสุดของบ้านหลังนี้คือเลขตั้งต้น เรียงด้วย id ไม่ใช่ reading_date
    // เพราะ reading_date เป็น date ล้วน วันเดียวกันจึงเท่ากันหมดจนเรียงไม่ออก
    const readings = await this.meterReadingRepository.find({
      where: { members_id: memberId },
      order: { id: 'ASC' },
      take: 2,
    });

    const baseline = readings[0];
    if (!baseline) {
      throw new UnprocessableEntityException(
        'บ้านหลังนี้ยังไม่มีการจดเลขมิเตอร์เลยครับ',
      );
    }

    const next = readings[1];
    if (next && newUnit > Number(next.meter_unit)) {
      throw new UnprocessableEntityException(
        `เลขตั้งต้นต้องไม่มากกว่าการจดครั้งถัดไป (${Number(next.meter_unit)}) ครับ — มิเตอร์ไม่เดินถอยหลัง`,
      );
    }

    const oldUnit = Number(baseline.meter_unit);
    if (oldUnit === newUnit)
      return { members_id: memberId, old_unit: oldUnit, new_unit: newUnit };

    await this.meterReadingRepository.manager.transaction(async (manager) => {
      await manager.update(MeterReadingEntity, baseline.id, {
        meter_unit: newUnit,
      });

      // log ต้องอยู่ในทรานแซกชันเดียวกับการแก้ ไม่งั้นจะเหลือ log ของการแก้ที่ rollback ไป
      // หรือแย่กว่า: แก้สำเร็จแต่ log หาย ซึ่งได้ผลเหมือนไม่เคยมีตาราง log เลย
      await this.readingLogsService.record(manager, {
        // การจดครั้งแรกไม่มีบิล — ดู db/migrate-initial-reading-edit.sql
        bills_id: null,
        meter_readings_id: baseline.id,
        members_id: memberId,
        old_unit: oldUnit,
        new_unit: newUnit,
        // ไม่มีหน่วยน้ำและไม่มียอดเงินให้เทียบ เพราะการจดครั้งแรกไม่ได้ออกบิล
        old_usage_unit: 0,
        new_usage_unit: 0,
        old_total_amount: 0,
        new_total_amount: 0,
        reason,
        photo_replaced: false,
        confirmed_flags: [],
        changed_by: dto.changed_by ?? null,
        changed_role: null,
      });
    });

    return { members_id: memberId, old_unit: oldUnit, new_unit: newUnit };
  }
}
