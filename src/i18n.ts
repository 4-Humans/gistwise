import { getLanguage } from "obsidian";
import { en, Strings } from "./locales/en";
import { ru } from "./locales/ru";

export type { Strings };

const LOCALES: Record<string, Strings> = { en, ru };

/** Strings in the language of the Obsidian interface; unknown languages fall back to English. */
export function t(): Strings {
	let lang = "en";
	try {
		lang = getLanguage() || "en";
	} catch {
		// Older Obsidian without getLanguage(): stay in English.
	}
	const code = lang.toLowerCase().replace("_", "-");
	return LOCALES[code] ?? LOCALES[code.split("-")[0] ?? "en"] ?? en;
}
