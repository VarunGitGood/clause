import { NextResponse } from 'next/server';

/** Wrap a handler so thrown errors become JSON 400/500 responses the UI can show. */
export function handle<A extends unknown[]>(fn: (...args: A) => Promise<unknown>) {
  return async (...args: A) => {
    try {
      return NextResponse.json(await fn(...args));
    } catch (e) {
      console.error(e);
      return NextResponse.json({ error: (e as Error).message }, { status: 400 });
    }
  };
}
