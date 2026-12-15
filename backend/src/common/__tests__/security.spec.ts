import { BadRequestException } from '@nestjs/common';
import {
  assertSafeRedirectTarget,
  assertSafeUrl,
  isBlockedAddress,
} from '../url-safety';
import { redactSecretsDeep } from '../redact';
import { esc } from '../../reports/reports.service';
import { readCookie, safeEqual } from '../../auth/auth-cookies';

describe('SSRF — assertSafeUrl', () => {
  it('refuse localhost, les IP privées et la métadonnée cloud', async () => {
    await expect(assertSafeUrl('http://localhost:3000')).rejects.toThrow(
      BadRequestException,
    );
    await expect(assertSafeUrl('http://127.0.0.1/admin')).rejects.toThrow(
      BadRequestException,
    );
    await expect(assertSafeUrl('http://10.1.2.3/')).rejects.toThrow(
      BadRequestException,
    );
    await expect(assertSafeUrl('http://192.168.1.10/')).rejects.toThrow(
      BadRequestException,
    );
    await expect(
      assertSafeUrl('http://169.254.169.254/latest/meta-data/'),
    ).rejects.toThrow(BadRequestException);
    await expect(assertSafeUrl('http://[::1]/')).rejects.toThrow(
      BadRequestException,
    );
    await expect(assertSafeUrl('http://service.internal/')).rejects.toThrow(
      BadRequestException,
    );
  });

  it('refuse les protocoles non HTTP(S)', async () => {
    await expect(assertSafeUrl('file:///etc/passwd')).rejects.toThrow(
      BadRequestException,
    );
    await expect(assertSafeUrl('ftp://example.com/file')).rejects.toThrow(
      BadRequestException,
    );
    await expect(assertSafeUrl('pas une url')).rejects.toThrow(
      BadRequestException,
    );
  });

  it('classe correctement les adresses', () => {
    expect(isBlockedAddress('8.8.8.8')).toBe(false);
    expect(isBlockedAddress('127.0.0.1')).toBe(true);
    expect(isBlockedAddress('172.16.0.1')).toBe(true);
    expect(isBlockedAddress('172.32.0.1')).toBe(false);
    expect(isBlockedAddress('::1')).toBe(true);
    expect(isBlockedAddress('2001:4860:4860::8888')).toBe(false);
  });
});

describe('SSRF — assertSafeRedirectTarget', () => {
  it('autorise une redirection publique (protocole correctement reconstruit)', async () => {
    // IP littérale publique : aucun DNS externe n'est résolu par ce test.
    await expect(
      assertSafeRedirectTarget({ hostname: '8.8.8.8', protocol: 'https:' }),
    ).resolves.toBeUndefined();
  });

  it('refuse une redirection vers une adresse privée', async () => {
    await expect(
      assertSafeRedirectTarget({ hostname: '127.0.0.1', protocol: 'http:' }),
    ).rejects.toThrow(BadRequestException);
  });
});

describe('redactSecretsDeep', () => {
  it('supprime api_key et api_headers à toute profondeur', () => {
    const payload = {
      id: 'plan',
      sources: [
        {
          id: 's1',
          metadata: {
            api_key: 'secret-value',
            api_headers: 'Authorization: Bearer secret',
            api_method: 'GET',
          },
        },
      ],
    };
    const result: any = redactSecretsDeep(payload);
    const metadata = result.sources[0].metadata;
    expect(metadata.api_key).toBeUndefined();
    expect(metadata.api_headers).toBeUndefined();
    expect(metadata.api_method).toBe('GET');
    expect(metadata.has_api_key).toBe(true);
    // La source d'origine n'est pas modifiée en place.
    expect((payload.sources[0].metadata as any).api_key).toBe('secret-value');
  });

  it('laisse intactes les structures sans secret', () => {
    const payload = { a: 1, b: { c: [{ d: 'x' }] } };
    expect(redactSecretsDeep(payload)).toEqual(payload);
  });
});

describe('Rapports — échappement HTML', () => {
  it('neutralise les balises et les attributs', () => {
    expect(esc('<script>alert(1)</script>')).toBe(
      '&lt;script&gt;alert(1)&lt;/script&gt;',
    );
    expect(esc('" onmouseover="x')).toBe('&quot; onmouseover=&quot;x');
    expect(esc("l'apostrophe")).toBe('l&#39;apostrophe');
    expect(esc(null)).toBe('');
    expect(esc(42)).toBe('42');
  });
});

describe('Cookies — lecture et comparaison', () => {
  it('lit un cookie parmi plusieurs et décode sa valeur', () => {
    const req: any = { headers: { cookie: 'a=1; va_csrf=abc%20def; va_at=xyz' } };
    expect(readCookie(req, 'va_csrf')).toBe('abc def');
    expect(readCookie(req, 'va_at')).toBe('xyz');
    expect(readCookie(req, 'absent')).toBeUndefined();
    expect(readCookie({ headers: {} } as any, 'va_at')).toBeUndefined();
  });

  it('compare en temps constant sans lever sur des longueurs différentes', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
  });
});
