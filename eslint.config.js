const js = require('@eslint/js');
const globals = require('globals');

module.exports = [
    { ignores: ['node_modules/**', 'public/uploads/**'] },
    js.configs.recommended,
    {
        // Serveur (Node.js)
        files: ['**/*.js'],
        ignores: ['public/**'],
        languageOptions: { ecmaVersion: 2022, sourceType: 'commonjs', globals: globals.node },
        rules: {
            'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none' }],
            'no-empty': ['error', { allowEmptyCatch: true }]
        }
    },
    {
        // Application web : scripts classiques qui partagent la portée globale (public/js/app/*.js)
        files: ['public/js/**/*.js'],
        languageOptions: {
            ecmaVersion: 2022,
            sourceType: 'script',
            globals: { ...globals.browser, io: 'readonly' }
        },
        rules: {
            'no-undef': 'off', // fonctions définies dans un autre module de l'application
            'no-unused-vars': 'off', // appelées depuis un autre module ou depuis le HTML
            'no-empty': ['error', { allowEmptyCatch: true }],
            'no-redeclare': 'error'
        }
    },
    {
        files: ['public/sw.js'],
        languageOptions: { ecmaVersion: 2022, sourceType: 'script', globals: globals.serviceworker },
        rules: { 'no-unused-vars': ['error', { caughtErrors: 'none' }] }
    },
    {
        files: ['tests/**/*.js'],
        languageOptions: { globals: { ...globals.node } }
    }
];
