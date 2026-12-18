import {
  Controller,
  Get,
  Header,
  NotFoundException,
  Param,
  StreamableFile,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { CurrentUser } from '../auth/current-user.decorator';
import type { JwtPayload } from '../auth/auth.constants';
import { Roles } from '../auth/roles.decorator';

@Roles('admin', 'member')
@Controller('uploads/meters')
export class MeterPhotosController {
  constructor(private readonly db: DataSource) {}

  @Get(':filename')
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  async findOne(
    @Param('filename') filename: string,
    @CurrentUser() user: JwtPayload,
  ) {
    if (!/^[a-zA-Z0-9_-]+\.(jpg|jpeg|png|webp)$/i.test(filename))
      throw new NotFoundException();
    const paths = [`/uploads/meters/${filename}`, `uploads/meters/${filename}`];
    const rows: unknown[] =
      user.role === 'admin'
        ? await this.db.query(
            'SELECT r.id FROM meter_readings r JOIN members m ON m.id = r.members_id WHERE r.evidence_photo IN (?, ?) AND m.villages_id = ? UNION SELECT u.id FROM unassigned_readings u WHERE u.evidence_photo IN (?, ?) AND u.villages_id = ?',
            [...paths, user.villages_id, ...paths, user.villages_id],
          )
        : await this.db.query(
            'SELECT r.id FROM meter_readings r JOIN account_members a ON a.members_id = r.members_id WHERE r.evidence_photo IN (?, ?) AND a.account_id = ?',
            [...paths, user.sub],
          );
    if (!rows.length) throw new NotFoundException();
    let file: Awaited<ReturnType<typeof open>> | undefined;
    try {
      file = await open(
        join(process.cwd(), 'uploads', 'meters', filename),
        'r',
      );
      return new StreamableFile(file.createReadStream(), {
        type: filename.toLowerCase().endsWith('.png')
          ? 'image/png'
          : filename.toLowerCase().endsWith('.webp')
            ? 'image/webp'
            : 'image/jpeg',
      });
    } catch {
      await file?.close().catch(() => undefined);
      throw new NotFoundException();
    }
  }
}
