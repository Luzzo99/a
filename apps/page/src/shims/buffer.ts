import type { Buffer as NodeBuffer } from 'node:buffer';
import { Buffer as Base } from 'buffer/';

const toBase64Url = (text: string) =>
  text.replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
const fromBase64Url = (text: string) => text.replaceAll('-', '+').replaceAll('_', '/');

/** The library has every encoding of Node but this one. */
const from = Base.from.bind(Base) as (value: unknown, ...rest: unknown[]) => Base;
const toString = Reflect.get(Base.prototype, 'toString') as (...rest: unknown[]) => string;

Object.assign(Base, {
  from: (value: unknown, encoding: unknown, ...rest: unknown[]) =>
    encoding === 'base64url'
      ? from(fromBase64Url(value as string), 'base64')
      : from(value, encoding, ...rest),
});
Object.assign(Base.prototype, {
  toString(this: Base, encoding: unknown, ...rest: unknown[]) {
    return encoding === 'base64url'
      ? toBase64Url(toString.call(this, 'base64', ...rest))
      : toString.call(this, encoding, ...rest);
  },
});

/** Takes the place of the `Buffer` of Node, in the browser. */
export const Buffer = Base as unknown as typeof NodeBuffer;
