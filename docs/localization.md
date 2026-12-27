# UI translations

The selectable languages are Russian, English and Spanish. German, French, Dutch, Kazakh and Ukrainian entries in renderer/messages.js are drafts for the new messages only.

1. Add each message as a stable key. Keep one entry per language in the order declared in languages. Use messageForUI(key, params) and textContent for dynamic values. Keep account and profile names outside the translation dictionary.
2. Use named placeholders, including {count} for updates. Provide the plural forms required by Intl.PluralRules and always provide other. Extend the placeholder contract in scripts/check-messages.js for new parameters. Use launcherMessages.date and .number for locale-sensitive values.
3. Run node scripts/check-messages.js and npm test. Review translations with a fluent speaker. Test language switching, persistence, dialogs, security warnings and long strings in the smallest window at 100%, 125% and 150%.
4. Before enabling a language, migrate or translate remaining legacy strings in localizer.js, translations.js, renderer.js and backend responses. Update settings validation and the language selector together. Passing checks for the new catalog alone is insufficient.

The existing static dictionary has a separate draft overlay in renderer/language-drafts.js. Run node scripts/check-language-drafts.js for validation or append --strict to require complete static coverage. This does not count hard-coded messages and patterns. Drafts are loaded only by tests.
