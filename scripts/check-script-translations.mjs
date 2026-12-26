#!/usr/bin/env node
/**
 * Checks that every built script with texts can be translated. Run it after
 * `pnpm run build`; it needs PHP and WP-CLI.
 *
 * - WordPress.org reads the texts from the built scripts, and skips the
 *   scripts its parser can't read. WP-CLI uses the same parser.
 * - Translations for on-demand scripts only load if
 *   `includes/ScriptTranslations.php` lists them.
 */

import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve( import.meta.dirname, '..' );

function extractTexts() {
	const directory = mkdtempSync( join( tmpdir(), 'cortext-texts-' ) );
	const pot = join( directory, 'cortext.pot' );
	try {
		const wp = execFileSync( 'which', [ 'wp' ], {
			encoding: 'utf8',
		} ).trim();
		const { status, stdout, stderr } = spawnSync(
			'php',
			[
				'-d',
				'memory_limit=2G',
				// WP-CLI prints a notice per token on newer PHP versions.
				'-d',
				'error_reporting=0',
				'-d',
				'display_errors=0',
				wp,
				'i18n',
				'make-pot',
				root,
				pot,
				'--domain=cortext',
				'--include=build/*.js',
				'--skip-php',
				'--skip-block-json',
				'--skip-theme-json',
				'--skip-audit',
				'--allow-root',
				'--debug',
			],
			{ encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
		);
		const output = stdout + stderr;
		if ( status !== 0 ) {
			throw new Error( `WP-CLI failed:\n${ output }` );
		}
		return {
			unreadable: output.match( /Could not parse file .*/g ) ?? [],
			scripts: new Set(
				readFileSync( pot, 'utf8' ).match( /build\/[^\s:]+\.js/g )
			),
		};
	} finally {
		rmSync( directory, { recursive: true } );
	}
}

function readRegisteredScripts() {
	return Object.values(
		JSON.parse(
			execFileSync(
				'php',
				[
					'-r',
					"define( 'ABSPATH', '/' ); require $argv[1]; echo json_encode( Cortext\\ScriptTranslations::SCRIPTS );",
					join( root, 'includes/ScriptTranslations.php' ),
				],
				{ encoding: 'utf8' }
			)
		)
	);
}

// Webpack's runtime maps every script an entry can request to its hash.
function readOnDemandScripts( entry ) {
	const runtime = readFileSync( join( root, entry ), 'utf8' ).match(
		/"\.js\?ver="\s*\+\s*\{([^}]*)\}/
	);
	if ( ! runtime ) {
		throw new Error( `No list of on-demand scripts found in ${ entry }.` );
	}
	return [ ...runtime[ 1 ].matchAll( /"?([^",:\s]+)"?\s*:\s*"/g ) ].map(
		( [ , name ] ) => `build/${ name }.js`
	);
}

const { unreadable, scripts } = extractTexts();
const problems = unreadable.map(
	( message ) =>
		`WordPress.org can't read the texts in a script. ${ message }`
);
const covered = new Set();

for ( const { entry, on_demand: listed } of readRegisteredScripts() ) {
	covered.add( entry );
	const requested = readOnDemandScripts( entry );
	requested.forEach( ( script ) => covered.add( script ) );

	for ( const script of requested ) {
		if ( scripts.has( script ) && ! listed.includes( script ) ) {
			problems.push(
				`${ script } has texts, but ${ entry } doesn't load its translations. Add it to includes/ScriptTranslations.php.`
			);
		}
	}
	for ( const script of listed ) {
		if (
			! requested.includes( script ) ||
			( ! scripts.has( script ) && ! unreadable.length )
		) {
			problems.push(
				`${ entry } doesn't request ${ script }, or it has no texts. Remove it from includes/ScriptTranslations.php.`
			);
		}
	}
}

for ( const script of scripts ) {
	if ( ! covered.has( script ) ) {
		problems.push(
			`${ script } has texts, but no script in includes/ScriptTranslations.php loads it.`
		);
	}
}

if ( problems.length ) {
	console.error( problems.join( '\n' ) );
	process.exit( 1 );
}
console.log(
	`Translations load for the ${ scripts.size } scripts with texts.`
);
