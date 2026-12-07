import { getJwtSecret, InvalidJwtSecretError } from './jwt-secret';

describe('getJwtSecret', () => {
  const original = process.env.JWT_SECRET;

  afterEach(() => {
    if (original === undefined) {
      delete process.env.JWT_SECRET;
    } else {
      process.env.JWT_SECRET = original;
    }
  });

  it('échoue si JWT_SECRET est absent', () => {
    delete process.env.JWT_SECRET;
    expect(() => getJwtSecret()).toThrow(InvalidJwtSecretError);
  });

  it('échoue si JWT_SECRET est vide', () => {
    process.env.JWT_SECRET = '   ';
    expect(() => getJwtSecret()).toThrow(InvalidJwtSecretError);
  });

  it('échoue si JWT_SECRET est trop court', () => {
    process.env.JWT_SECRET = 'trop-court';
    expect(() => getJwtSecret()).toThrow(InvalidJwtSecretError);
  });

  it('échoue sur les placeholders de repli', () => {
    process.env.JWT_SECRET = 'SECRET_KEY_SUPER_FORTE';
    expect(() => getJwtSecret()).toThrow(InvalidJwtSecretError);

    process.env.JWT_SECRET = 'your_jwt_secret_key';
    expect(() => getJwtSecret()).toThrow(InvalidJwtSecretError);
  });

  it('retourne le secret valide', () => {
    const valid = 'a'.repeat(32);
    process.env.JWT_SECRET = valid;
    expect(getJwtSecret()).toBe(valid);
  });
});
