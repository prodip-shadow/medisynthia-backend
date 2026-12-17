export const normalizePhone = (phone) => {
  if (phone === null || phone === undefined) return '';
  let cleaned = String(phone).trim().replace(/[\s\-()]/g, '');
  if (cleaned.startsWith('+8801')) {
    cleaned = '0' + cleaned.slice(4);
  } else if (cleaned.startsWith('8801')) {
    cleaned = '0' + cleaned.slice(3);
  }
  return cleaned;
};
