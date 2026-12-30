import { describe, expect, it } from 'vitest';
import { upiLink, whatsappLink } from './links';

describe('upiLink', () => {
  it('builds a prefilled pay link', () => {
    expect(upiLink('riya@okhdfc', 'Riya Sen', 30050, 'Rent share')).toBe(
      'upi://pay?pa=riya@okhdfc&pn=Riya%20Sen&am=300.50&cu=INR&tn=Rent%20share',
    );
  });

  it('truncates the note to 50 characters', () => {
    const link = upiLink('riya@okhdfc', 'Riya', 100, 'x'.repeat(80));
    expect(link.endsWith(`tn=${'x'.repeat(50)}`)).toBe(true);
  });

  it('rejects a bad VPA', () => {
    expect(() => upiLink('not a vpa', 'Riya', 100, 'x')).toThrow('valid UPI ID');
    expect(() => upiLink('riya@', 'Riya', 100, 'x')).toThrow();
    expect(() => upiLink('a@b&am=1', 'Riya', 100, 'x')).toThrow();
  });
});

describe('whatsappLink', () => {
  it('builds a wa.me link with encoded text', () => {
    expect(whatsappLink('9876543210', 'Hi & bye')).toBe('https://wa.me/919876543210?text=Hi%20%26%20bye');
  });

  it('rejects a bad phone number', () => {
    expect(() => whatsappLink('1234567890', 'x')).toThrow('10-digit');
    expect(() => whatsappLink('98765', 'x')).toThrow();
    expect(() => whatsappLink('+919876543210', 'x')).toThrow();
  });
});
