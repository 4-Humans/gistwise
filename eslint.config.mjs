// eslint.config.mjs
import { defineConfig, globalIgnores } from "eslint/config";
import obsidianmd from "eslint-plugin-obsidianmd";

export default defineConfig([
	// The command line tool in cli/ is checked too, as the Obsidian directory does.
	globalIgnores(["**/node_modules", "**/dist", "main.js", "esbuild.config.mjs", "tests", "cli/tests", "cli/esbuild.mjs", "cli/eslint.config.mjs"]),
	...obsidianmd.configs.recommended,
	{
		languageOptions: {
			parserOptions: {
				projectService: {
					allowDefaultProject: ["eslint.config.*"],
				},
			},
		},
	},
]);
