import { imageUploadOptions, validateImage } from '../security/upload';
import {
  Controller,
  Get,
  Post,
  Body,
  Param,
  UseInterceptors,
  UploadedFile,
  BadRequestException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiTags,
  ApiOperation,
  ApiConsumes,
  ApiBody,
  ApiBearerAuth,
} from '@nestjs/swagger';
import { MeterReadingsService } from '../service/meter-readings.service';
import 'multer';
import { CreateMeterReadingDto } from '../dto/create-meter-reading.dto'; // เช็ค Path ให้ตรงด้วยนะครับ
import { Roles } from 'src/auth/roles.decorator';
import { CurrentUser } from 'src/auth/current-user.decorator';
// ต้องเป็น `import type` เพราะ tsconfig เปิด isolatedModules + emitDecoratorMetadata ไว้
import type { JwtPayload } from 'src/auth/auth.constants';

@ApiTags('Meter Readings (การจดมิเตอร์น้ำ)')
// 🔐 ทั้ง controller นี้เป็นงานฝั่งผู้ดูแลหมู่บ้าน — ต้องล็อกอินเป็น admin เท่านั้น
//    เมื่อเปิดระบบล็อกอินลูกบ้านแล้ว ค่อยแยก route ที่ลูกบ้านดูได้ออกมาทีหลัง
@Roles('admin')
@ApiBearerAuth()
@Controller('meter-readings')
export class MeterReadingsController {
  constructor(private readonly meterReadingsService: MeterReadingsService) {}

  @Post()
  @ApiOperation({ summary: 'บันทึกการจดมิเตอร์น้ำประจำเดือนลงฐานข้อมูล' })
  async create(
    @Body() createMeterReadingDto: CreateMeterReadingDto,
    @CurrentUser() user: JwtPayload,
  ) {
    // create_by มาจาก token ไม่ใช่ body — เหตุผลเดียวกับ BillsController.create
    return await this.meterReadingsService.create({
      ...createMeterReadingDto,
      create_by: user.sub,
    });
  }

  @Get()
  @ApiOperation({ summary: 'ดูประวัติการจดมิเตอร์ทั้งหมด' })
  async findAll(@CurrentUser() user: JwtPayload) {
    return await this.meterReadingsService.findAll(user.villages_id!);
  }

  @Get('member/:memberId')
  @ApiOperation({ summary: 'ดูประวัติการจดมิเตอร์แยกตาม ID ลูกบ้าน' })
  async findByMember(@Param('memberId') memberId: string) {
    return await this.meterReadingsService.findByMember(+memberId);
  }

  // --- Endpoint สำหรับรับอัปโหลดรูปภาพ ---
  @Post('ocr-upload')
  @ApiOperation({
    summary: 'อัปโหลดรูปมิเตอร์เพื่อให้อ่านตัวเลขอัตโนมัติ (AI)',
  })
  @ApiConsumes('multipart/form-data') // บอก Swagger ว่ารับข้อมูลแบบอัปโหลดไฟล์
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: {
          type: 'string',
          format: 'binary',
          description: 'ไฟล์รูปถ่ายมิเตอร์น้ำ (.jpg, .png)',
        },
      },
    },
  })
  @UseInterceptors(FileInterceptor('file', imageUploadOptions)) // รับไฟล์จาก Key ที่ชื่อว่า 'file'
  async uploadForOcr(@UploadedFile() file: Express.Multer.File) {
    if (!file) {
      throw new BadRequestException('กรุณาแนบไฟล์รูปภาพมาด้วย');
    }

    // โยน Buffer ของไฟล์ที่ได้รับ ไปให้ Service จัดการ
    await validateImage(file);
    return await this.meterReadingsService.extractMeterUnit(file.buffer);
  }
}
