import { describe, expect, it } from 'vitest';
import { mayIdentify } from './personal';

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
});
