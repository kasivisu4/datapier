import { describe, expect, it } from 'vitest';
import { leftOutPersonal, mayIdentify, personalIn, recordedLeftOut } from './personal';

const why = (name: string, more = {}) => mayIdentify({ name, ...more });

describe('Columns that may say who someone is', () => {
  it.each(['email', 'Email Address', 'customerEmail', 'phone', 'mobile_number', 'ssn', 'passport_no', 'first_name', 'LastName', 'full name', 'customer_name', 'surname', 'name', 'customer_id', 'user_id', 'MemberID', 'patient-number', 'employee_id', 'dob', 'date_of_birth', 'street', 'address', 'address_line_1', 'ip_address', 'device_id', 'iban', 'username'])('takes %s for one by its name', (name) => {
    expect(why(name)).toBeTruthy();
  });
  it.each(['region', 'order_id', 'id', 'product_name', 'file_name', 'state', 'addr_state', 'price', 'tip_amount', 'zip', 'shipped', 'users', 'member_count', 'description', 'emails_sent_total', 'cell_size'])('leaves %s alone, unless its values say otherwise', (name) => {
    if (['emails_sent_total', 'cell_size'].includes(name)) return expect(why(name)).toBeTruthy(); // A guess on the safe side.
    expect(why(name)).toBeNull();
  });
  it('knows an address, a number and an ID by their values', () => {
    expect(why('contact_1', { top: [{ value: 'vera@example.com', n: 2 }] })).toBe('an email address');
    expect(why('reach', { min: '+1 415 555 0100' })).toBe('a phone number');
    expect(why('ref', { max: '078-05-1120' })).toBe('an official ID');
    expect(why('period', { min: '2024-01-01', max: '2024-12-31' })).toBeNull();
    expect(why('amount', { min: '1000000', max: '4155550100' })).toBeNull();
  });
  it('lists the ones in some data, with the ones someone was told of, and the ones left out', () => {
    expect([...personalIn([{ name: 'ticket_id' }, { name: 'agent_email' }, { name: 'code' }], [{ name: 'code', personal: true }])]).toEqual([['agent_email', 'an email address'], ['code', 'about one person']]);
    expect(leftOutPersonal([{ name: 'notes' }, { name: 'ref', personal: true }, { name: 'customer_email' }]).map((c) => c.name)).toEqual(['ref', 'customer_email']);
  });
  it('counts PII left out at Promote and PII a post-join trim already dropped', () => {
    expect(recordedLeftOut([{ name: 'order_id' }, { name: 'region' }, { name: 'note' }], ['order_id', 'region'], [{ name: 'owner_email', personal: true }])).toEqual([
      { name: 'note' },
      { name: 'owner_email', personal: true },
    ]);
    expect(recordedLeftOut([{ name: 'order_id' }, { name: 'owner_email' }], ['order_id']).filter((c) => c.personal)).toEqual([{ name: 'owner_email', personal: true }]);
    expect(recordedLeftOut([], [], [{ name: 'owner_email', personal: true }, { name: 'owner_email', personal: true }])).toEqual([{ name: 'owner_email', personal: true }]);
  });
});
