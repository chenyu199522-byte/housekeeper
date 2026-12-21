/** Opaque local representation. Never export or pass to business logic without unpacking. */
export type PackedProfile<T = unknown> = {
  id: string;
  __hkPackedProfile: {
    version: 1;
    images: string[];
    pages: string[];
    digest: string;
  };
  readonly __decodedType?: T;
};
export function isPackedProfile(value: unknown): value is PackedProfile;
export function requirePlainProfile(value: unknown): void;
export function verifiedProfileKeys(value: unknown): Promise<string[]>;
export function profileKeys(value: unknown): string[];
export function packProfile<T>(value: T): Promise<{profile: T | PackedProfile<T>; blobs: Map<string,string>}>;
export function unpackProfile<T>(
  value: T | PackedProfile<T>,
  read: (key: string) => string | undefined | Promise<string | undefined>,
): Promise<T>;
