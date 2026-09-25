import { LoginRateLimitGuard } from '../security/login-rate-limit.guard';
import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { AuthService } from 'src/service/auth.service';
import { AuthRegisterDto } from 'src/dto/auth-register.dto';
import { AuthLoginDto } from 'src/dto/auth-login.dto';
import { MemberAuthDto } from 'src/dto/member-auth.dto';
import { Public } from 'src/auth/public.decorator';
import { CurrentUser } from 'src/auth/current-user.decorator';
// ต้องเป็น `import type` เพราะ tsconfig เปิด isolatedModules + emitDecoratorMetadata ไว้
import type { JwtPayload } from 'src/auth/auth.constants';

@ApiTags('Auth (เข้าสู่ระบบ / สมัครสมาชิก)')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  // สมัครบัญชีเจ้าหน้าที่จากหน้า Login ได้ โดยไม่ต้องมีบัญชีเดิม
  @Public()
  @UseGuards(LoginRateLimitGuard)
  @Post('register')
  @ApiOperation({
    summary: 'สมัครบัญชีเจ้าหน้าที่ (คืน access_token หลังสมัครสำเร็จ)',
  })
  register(@Body() data: AuthRegisterDto) {
    return this.authService.register(data);
  }

  @Public()
  @UseGuards(LoginRateLimitGuard)
  @Post('login')
  @ApiOperation({
    summary: 'เข้าสู่ระบบ (คืน access_token ไว้แนบกับ request ถัดไป)',
  })
  login(@Body() data: AuthLoginDto) {
    return this.authService.login(data);
  }

  @Public()
  @UseGuards(LoginRateLimitGuard)
  @Post('member/login')
  @ApiOperation({ summary: 'เข้าสู่ระบบลูกบ้านด้วยเบอร์โทร' })
  loginMember(@Body() data: MemberAuthDto) {
    return this.authService.loginMember(data);
  }

  // ใช้ให้หน้าบ้านเช็คว่า token ที่เก็บไว้ยังใช้ได้ไหม และรู้ว่าตอนนี้ล็อกอินเป็นใคร/role อะไร
  @Get('me')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'ดูข้อมูลผู้ใช้ที่ล็อกอินอยู่' })
  me(@CurrentUser() user: JwtPayload) {
    return user;
  }
}
