import { Test } from '@nestjs/testing';
import { APP_GUARD } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AuthController } from './auth.controller';
import { AuthService } from '../service/auth.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { LoginRateLimitGuard } from '../security/login-rate-limit.guard';
import { configureApp } from '../app.setup';

describe('Public registration', () => {
  let app: NestExpressApplication;
  let base: string;
  const register = jest.fn().mockResolvedValue({
    access_token: 'new-account-token',
    user: { id: 2, role: 'admin', admin_role: 'staff' },
  });
  const payload = {
    fname: 'สมชาย',
    lname: 'ใจดี',
    email: 'new@example.com',
    password: 'password123',
    village_name: 'ทดสอบ',
    village_no: '1',
    provinces_id: 1,
    districts_id: 1,
    subdistricts_id: 1,
  };

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [
        { provide: AuthService, useValue: { register } },
        { provide: JwtService, useValue: { verifyAsync: jest.fn() } },
        LoginRateLimitGuard,
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: RolesGuard },
      ],
    }).compile();
    app = module.createNestApplication<NestExpressApplication>({
      bodyParser: false,
      logger: false,
    });
    configureApp(app);
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();
  });
  afterEach(async () => {
    await app?.close();
  });
  beforeEach(() => register.mockClear());
  const submit = (body: unknown = payload) =>
    fetch(`${base}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

  it('allows a guest to register without an authorization token', async () => {
    const response = await submit();
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({
      access_token: 'new-account-token',
    });
    expect(register).toHaveBeenCalledWith(payload);
  });

  it('still validates passwords and strips client-supplied privileges', async () => {
    expect((await submit({ ...payload, password: '1234567' })).status).toBe(
      400,
    );
    expect(register).not.toHaveBeenCalled();
    expect((await submit({ ...payload, admin_role: 'owner' })).status).toBe(
      201,
    );
    expect(register).toHaveBeenCalledWith(payload);
  });

  it('keeps authenticated endpoints protected', async () => {
    expect((await fetch(`${base}/auth/me`)).status).toBe(401);
  });

  it('limits repeated registration requests', async () => {
    for (let i = 0; i < 20; i++) expect((await submit()).status).toBe(201);
    const blocked = await submit();
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get('Retry-After')).toBeTruthy();
    expect(register).toHaveBeenCalledTimes(20);
  });
});
