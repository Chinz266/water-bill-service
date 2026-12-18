/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return */
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { JwtService } from '@nestjs/jwt';

// Called by test-database.ts inside its disposable restored database and image directory.
export async function verifyVillageIsolation(c: any): Promise<string[]> {
  const {
    request,
    database,
    app,
    base,
    registered,
    token,
    memberToken,
    admin,
    village,
    member,
    bill,
    payload,
    password,
    ids,
    month,
    year,
  } = c;
  const checks: string[] = [];
  const secondToken = registered.data.access_token;
  const secondVillage = registered.data.user.villages_id;
  const secondAdmin = registered.data.user.id;
  const check = async (
    method: string,
    path: string,
    body: unknown,
    who: string,
    expected: number,
  ) => {
    const result = await request(method, path, body, who);
    assert.equal(
      result.status,
      expected,
      `${method} ${path}: ${JSON.stringify(result.data)}`,
    );
    return result.data;
  };
  for (const path of [
    '/bills',
    '/meter-readings',
    '/reports',
    '/readings/unassigned',
    '/water-rates',
    '/audit/flags',
    '/audit/reading-logs',
  ]) {
    assert.deepEqual(
      await check('GET', path, undefined, secondToken, 200),
      [],
      `New village leaked ${path}`,
    );
  }
  assert.deepEqual(
    await check('POST', '/member/all', {}, secondToken, 201),
    [],
  );
  assert.deepEqual(
    (await check('GET', '/villages', undefined, secondToken, 200)).map(
      (v: any) => v.id,
    ),
    [secondVillage],
  );
  assert.deepEqual(
    (await check('POST', '/admin/all', {}, secondToken, 201)).map(
      (a: any) => a.id,
    ),
    [secondAdmin],
  );
  assert.deepEqual(
    (await check('GET', '/me/admins', undefined, memberToken, 200)).map(
      (a: any) => a.id,
    ),
    [admin],
  );
  const firstRate = (
    await request('GET', '/water-rates/active', undefined, token)
  ).data.id;
  const secondRate = await check(
    'POST',
    '/water-rates',
    { price_per_unit: 25, status: 'Active', create_by: admin },
    secondToken,
    201,
  );
  assert.equal(secondRate.villages_id, secondVillage);
  assert.equal(secondRate.create_by, secondAdmin);
  assert.equal(
    (await request('GET', '/water-rates/active', undefined, token)).data.id,
    firstRate,
  );
  const [firstHouse] = await database.query(
    'SELECT house_no FROM members WHERE id = ?',
    [member],
  );
  const secondMember = await check(
    'POST',
    '/member/create',
    {
      fname: 'Other',
      lname: 'Village',
      house_no: firstHouse[0].house_no,
      create_by: admin,
    },
    secondToken,
    201,
  );
  assert.equal(secondMember.villages_id, secondVillage);
  assert.equal(secondMember.create_by, secondAdmin);
  const updatedMember = await check(
    'POST',
    '/member/update',
    { id: secondMember.id, fname: 'Updated' },
    secondToken,
    201,
  );
  assert.equal(updatedMember.fname, 'Updated');
  assert.equal(updatedMember.villages_id, secondVillage);
  checks.push(
    'House numbers, active rates, admin profiles, resident contacts and lists are village scoped',
  );
  const secondBill = await check(
    'POST',
    '/bills/scan',
    { ...payload, members_id: secondMember.id, water_rates_id: secondRate.id },
    secondToken,
    201,
  );
  assert.notEqual(
    secondBill.id,
    bill.id,
    'Reused client UUID must not expose another village bill',
  );
  assert.equal(Number(secondBill.total_amount), 250);
  const queued = await check(
    'POST',
    '/readings/unassigned',
    { meter_photo: payload.meter_photo, meter_unit: 40, members_id: member },
    token,
    201,
  );
  const ownQueue = await check(
    'POST',
    '/readings/unassigned',
    { meter_photo: payload.meter_photo, meter_unit: 45 },
    secondToken,
    201,
  );
  assert.equal(ownQueue.villages_id, secondVillage);
  const report = await check(
    'POST',
    '/me/reports',
    { members_id: member, category: 'OTHER', detail: 'Isolation test' },
    memberToken,
    201,
  );
  const cross: [string, string, unknown][] = [
    ['POST', '/member/find-one', { id: member }],
    ['POST', '/member/update', { id: member, fname: 'Changed' }],
    ['POST', '/member/remove', { id: member }],
    [
      'POST',
      '/member/initial-reading',
      { id: member, initial_meter_unit: 20, reason: 'test' },
    ],
    ['POST', '/member/create', { villages_id: village, house_no: 'X' }],
    ['GET', `/villages/${village}`, undefined],
    ['PATCH', `/villages/${village}`, { village_name: 'Changed' }],
    ['POST', '/admin/find-one', { id: admin }],
    ['POST', '/admin/update', { id: admin, password: 'Changed123' }],
    ['GET', `/meters/member/${member}`, undefined],
    ['POST', '/meters/register', { members_id: member }],
    ['POST', '/meters/replace', { members_id: member, old_final_unit: 20 }],
    ['GET', `/meter-readings/member/${member}`, undefined],
    [
      'POST',
      '/meter-readings',
      {
        members_id: member,
        meter_unit: 20,
        reading_date: new Date().toISOString().slice(0, 10),
      },
    ],
    ['GET', `/bills/${bill.id}`, undefined],
    ['POST', `/bills/${bill.id}/pay`, {}],
    ['DELETE', `/bills/${bill.id}`, undefined],
    ['PATCH', `/bills/${bill.id}/status`, { payment_status: 'Pending' }],
    [
      'GET',
      `/bills/member/${member}/previous?month=${month}&year=${year}`,
      undefined,
    ],
    [
      'GET',
      `/bills/member/${member}/month?month=${month}&year=${year}`,
      undefined,
    ],
    [
      'POST',
      '/bills',
      {
        meter_readings_id: bill.meter_readings_id,
        water_rates_id: secondRate.id,
      },
    ],
    ['POST', '/bills/scan', { ...payload, members_id: secondMember.id }],
    [
      'GET',
      `/readings/unassigned/${queued.id}?month=${month}&year=${year}`,
      undefined,
    ],
    ['POST', `/readings/unassigned/${queued.id}/discard`, {}],
    [
      'POST',
      `/readings/unassigned/${ownQueue.id}/assign`,
      { members_id: member, water_rates_id: secondRate.id },
    ],
    ['PATCH', `/reports/${report.id}`, { admin_reply: 'Changed' }],
    ['DELETE', `/reports/${report.id}`, undefined],
    ['GET', `/bills/outstanding?villages_id=${village}`, undefined],
    ['GET', `/audit/flags?members_id=${member}`, undefined],
  ];
  for (const [method, path, body] of cross)
    await check(method, path, body, secondToken, 404);
  for (const path of ['/admin/create', '/admin/remove', '/villages'])
    await check('POST', path, {}, secondToken, 403);
  checks.push(
    `Cross-village read/write/payment/delete/reference attacks rejected on ${cross.length} paths`,
  );
  assert.equal(
    (await check('GET', `/bills/${secondBill.id}`, undefined, secondToken, 200))
      .id,
    secondBill.id,
  );
  await check(
    'PATCH',
    `/villages/${secondVillage}`,
    { village_name: 'Second village updated' },
    secondToken,
    200,
  );
  const [reading] = await database.query(
    'SELECT evidence_photo FROM meter_readings WHERE id = ?',
    [bill.meter_readings_id],
  );
  const photoPath = reading[0].evidence_photo;
  assert.equal((await fetch(base + photoPath)).status, 401);
  assert.equal(
    (
      await fetch(base + photoPath, {
        headers: { Authorization: `Bearer ${secondToken}` },
      })
    ).status,
    404,
  );
  assert.equal(
    (
      await fetch(base + photoPath, {
        headers: { Authorization: `Bearer ${token}` },
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await fetch(base + photoPath, {
        headers: { Authorization: `Bearer ${memberToken}` },
      })
    ).status,
    200,
  );
  checks.push(
    'Meter evidence requires authenticated village ownership or linked resident household',
  );
  const legacyToken = await app.get(JwtService).signAsync({
    sub: secondAdmin,
    role: 'admin',
    admin_role: 'owner',
    villages_id: village,
  });
  assert.deepEqual(
    (await check('GET', '/villages', undefined, legacyToken, 200)).map(
      (v: any) => v.id,
    ),
    [secondVillage],
  );
  await database.execute('UPDATE admin SET villages_id = NULL WHERE id = ?', [
    secondAdmin,
  ]);
  await check('GET', '/bills', undefined, secondToken, 403);
  await database.execute('UPDATE admin SET villages_id = ? WHERE id = ?', [
    secondVillage,
    secondAdmin,
  ]);
  checks.push(
    'Database ownership overrides stale village claims; unassigned legacy accounts fail closed',
  );
  const [before] = await database.query(
    'SELECT (SELECT COUNT(*) FROM admin) admins, (SELECT COUNT(*) FROM villages) villages',
  );
  const failed = await request('POST', '/auth/register', {
    fname: 'Fail',
    lname: 'Test',
    email: `failed-${randomUUID()}@example.invalid`,
    password,
    village_name: 'Rollback',
    village_no: '1',
    provinces_id: 2147483647,
    districts_id: ids[1],
    subdistricts_id: ids[2],
  });
  assert.equal(failed.status, 422);
  const [after] = await database.query(
    'SELECT (SELECT COUNT(*) FROM admin) admins, (SELECT COUNT(*) FROM villages) villages',
  );
  assert.deepEqual(after, before);
  checks.push(
    'Invalid signup creates neither an account nor an orphan village',
  );
  assert.deepEqual(
    await check('GET', '/reports', undefined, secondToken, 200),
    [],
  );
  assert.equal(
    (await check('GET', '/readings/unassigned', undefined, secondToken, 200))
      .length,
    1,
  );
  assert.equal(
    (await check('GET', '/audit/housekeeping', undefined, secondToken, 200))
      .pending_unassigned,
    1,
  );
  await database.execute(
    'UPDATE unassigned_readings SET create_date = DATE_SUB(NOW(), INTERVAL 100 DAY) WHERE id IN (?, ?)',
    [queued.id, ownQueue.id],
  );
  const cleanup = await check(
    'POST',
    '/audit/housekeeping/run',
    {},
    secondToken,
    201,
  );
  assert.equal(cleanup.unassigned_discarded, 1);
  const [kept] = await database.query(
    'SELECT status FROM unassigned_readings WHERE id = ?',
    [queued.id],
  );
  assert.equal(kept[0].status, 'Pending');
  checks.push(
    'Village maintenance discards only its own stale queue; other village evidence remains',
  );
  return checks;
}
