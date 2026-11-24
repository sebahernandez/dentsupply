import { describe, expect, it } from 'vitest';
import { sanitizeDescription } from './sanitizer.js';

describe('Contenido original no ejecutable (sanitizador)', () => {
  it('conserva el formato seguro', () => {
    expect(
      sanitizeDescription(
        '<p>Hola <strong>mundo</strong></p><ul><li>uno</li></ul>',
      ),
    ).toBe('<p>Hola <strong>mundo</strong></p><ul><li>uno</li></ul>');
  });

  it('elimina scripts con su contenido', () => {
    const out = sanitizeDescription('<p>ok</p><script>alert(1)</script>');
    expect(out).toBe('<p>ok</p>');
    expect(out).not.toMatch(/script|alert/i);
  });

  it.each([
    ['<img src=x onerror=alert(1)>'],
    ['<p onclick="alert(1)">x</p>'],
    ['<a href="https://ok.test" onmouseover="alert(1)">x</a>'],
    ['<svg onload=alert(1)></svg>'],
    ['<body onload=alert(1)>x</body>'],
  ])('elimina manejadores de eventos: %s', (html) => {
    expect(sanitizeDescription(html)).not.toMatch(/on\w+\s*=|alert/i);
  });

  it.each([
    ['<a href="javascript:alert(1)">x</a>'],
    ['<a href="JaVaScRiPt:alert(1)">x</a>'],
    ['<a href=" javascript:alert(1)">x</a>'],
    ['<a href="data:text/html;base64,PHNjcmlwdD4=">x</a>'],
    ['<a href="vbscript:msgbox(1)">x</a>'],
    ['<a href="//evil.test/x">x</a>'],
  ])('elimina URLs peligrosas: %s', (html) => {
    expect(sanitizeDescription(html)).not.toMatch(
      /javascript|data:|vbscript|evil\.test/i,
    );
  });

  it('permite enlaces https y los endurece', () => {
    const out = sanitizeDescription('<a href="https://ok.test/p">ver</a>');
    expect(out).toContain('href="https://ok.test/p"');
    expect(out).toContain('rel="noopener noreferrer nofollow"');
  });

  it.each([
    ['<iframe src="https://evil.test"></iframe>'],
    ['<object data="x"></object>'],
    ['<embed src="x">'],
    ['<style>body{display:none}</style>'],
    ['<form action="https://evil.test"><input></form>'],
    ['<img src="https://evil.test/x.png">'],
  ])('elimina etiquetas no permitidas: %s', (html) => {
    expect(sanitizeDescription(html)).not.toMatch(
      /<(iframe|object|embed|style|form|input|img)/i,
    );
  });

  it('elimina estilos en línea', () => {
    expect(sanitizeDescription('<p style="position:fixed">x</p>')).toBe(
      '<p>x</p>',
    );
  });

  it('escapa el texto en lugar de ejecutarlo', () => {
    expect(sanitizeDescription('1 < 2 & <b>3</b>')).toBe(
      '1 &lt; 2 &amp; <b>3</b>',
    );
  });

  it('no modifica la cadena original', () => {
    const original = '<script>alert(1)</script><p>x</p>';
    const copy = original;
    sanitizeDescription(original);
    expect(original).toBe(copy);
  });
});
