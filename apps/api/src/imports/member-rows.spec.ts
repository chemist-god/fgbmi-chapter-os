import { normaliseMemberRow, parseLooseDate, suggestMapping } from './member-rows';

describe('parseLooseDate', () => {
  it.each([
    ['1988-03-14', '1988-03-14'],
    ['14/03/1988', '1988-03-14'],
    ['4-7-91', '1991-07-04'],
    ['45000', '2023-03-15'],
    ['31/02/1990', null],
    ['soon', null],
  ])('%s -> %s', (input, expected) => {
    expect(parseLooseDate(input)).toBe(expected);
  });
});

describe('suggestMapping', () => {
  it('matches common spreadsheet headers', () => {
    expect(suggestMapping(['Surname', 'First Name', 'Mobile', 'E-mail', 'DOB'])).toEqual({
      lastName: 'Surname',
      firstName: 'First Name',
      phone: 'Mobile',
      email: 'E-mail',
      dob: 'DOB',
    });
  });
  it('matches address and professional category columns', () => {
    expect(suggestMapping(['Residential Address', 'Industry'])).toEqual({
      residentialAddress: 'Residential Address',
      professionalCategory: 'Industry',
    });
  });
});

describe('normaliseMemberRow', () => {
  it('splits a full name and title-cases it', () => {
    const r = normaliseMemberRow({ Name: "  nii  ADJEI-o'brien  " }, { fullName: 'Name' });
    expect(r.normalised).toMatchObject({ firstName: 'Nii', lastName: "Adjei-O'Brien" });
  });
  it('flags missing names as errors', () => {
    expect(normaliseMemberRow({ Name: 'Prince' }, { fullName: 'Name' }).errors).toEqual([
      'Last name is missing',
    ]);
  });
});
