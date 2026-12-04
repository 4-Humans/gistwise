/** What the plugin and the command line tool share about the precise model, without loading it. */

/** The model's name, kept with the vectors it read. */
export const PRECISE_NAME = "bekko-embedding-v1-a8m";

/** How cosines of the precise model turn into percentages (measured on Russian and English notes). */
export const PRECISE_SCALE: [number, number][] = [
	[0.3, 0],
	[0.5, 50],
	[0.7, 90],
	[0.8, 100],
];

/** A part of a note is read with what the note is about first (title, aliases, tags, description), the way the model was measured. */
export function preciseText(about: string, text: string): string {
	return about ? `${about}\n${text}` : text;
}
