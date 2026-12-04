declare module "brotli/decompress" {
	/** Unpacks a Brotli stream; with the size known, no pass is spent finding it. */
	export default function decompress(buffer: Uint8Array, outputSize?: number): Uint8Array;
}
