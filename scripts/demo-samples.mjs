#!/usr/bin/env node
/**
 * Makes `playground/samples/library.zip`, the ready-made sample library of the
 * Playground demos, or checks with `--check` that it has the current samples.
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PLAYGROUND_CLI = '@wp-playground/cli@3.1.72';
const COMMAND = 'pnpm run demo:samples';

/**
 * Identifies the samples by the files they come from, as `fingerprint()` in
 * `playground/samples/import.php` does.
 */
export function fingerprint( root ) {
	const assets = fs
		.readdirSync( path.join( root, 'seed-assets' ), {
			recursive: true,
			withFileTypes: true,
		} )
		.filter( ( entry ) => entry.isFile() && ! entry.name.startsWith( '.' ) )
		.map( ( entry ) =>
			path.relative( root, path.join( entry.parentPath, entry.name ) )
		);
	const lines = [ 'includes/CLI/SeedDummyCollections.php', ...assets ]
		.sort( ( a, b ) =>
			Buffer.compare( Buffer.from( a ), Buffer.from( b ) )
		)
		.map( ( file ) => {
			const contents = fs.readFileSync( path.join( root, file ) );
			return `${ file }:${ sha256( contents ) }`;
		} );
	return sha256( lines.join( '\n' ) );
}

function sha256( contents ) {
	return createHash( 'sha256' ).update( contents ).digest( 'hex' );
}

/**
 * Returns what a library must not have: anything that isn't a sample, or an
 * address the import couldn't replace.
 */
export function findProblems( library ) {
	const json = JSON.stringify( library );
	const problems = [];
	for ( const [ what, pattern ] of [
		[ 'a local address', /localhost|127\.0\.0\.1|playground\.wordpress/ ],
		[ 'a path of this computer', /\/(Users|home|tmp|wordpress)\// ],
		[ 'a password hash or a session', /\$wp\$|\$P\$|session_tokens/ ],
		[ 'an address inside serialized data', /s:\d+:\\"[^"]*\{\{home\}\}/ ],
	] ) {
		const found = json.match( pattern );
		if ( found ) {
			problems.push( `${ what }: ${ found[ 0 ] }` );
		}
	}
	return problems;
}

function build( root ) {
	if ( ! fs.existsSync( path.join( root, 'vendor/autoload.php' ) ) ) {
		throw new Error( 'Run `composer install` first.' );
	}

	const samples = path.join( root, 'playground/samples' );
	const temp = fs.mkdtempSync( path.join( os.tmpdir(), 'cortext-samples-' ) );
	const out = path.join( temp, 'out' );
	fs.mkdirSync( out );

	try {
		const current = fingerprint( root );
		const blueprint = path.join( temp, 'blueprint.json' );
		const run = ( file, env = '' ) => ( {
			step: 'runPHP',
			code: `<?php require '/wordpress/wp-load.php'; ${ env } require WP_PLUGIN_DIR . '/cortext/playground/samples/${ file }';`,
		} );
		fs.writeFileSync(
			blueprint,
			JSON.stringify( {
				constants: { CORTEXT_USAGE_SHARING: false },
				steps: [
					{
						step: 'activatePlugin',
						pluginPath: 'cortext/cortext.php',
					},
					run( 'seed.php' ),
					run(
						'export.php',
						`putenv( 'SAMPLES_OUT=/samples/out' ); putenv( 'SAMPLES_FINGERPRINT=${ current }' );`
					),
				],
			} )
		);
		execFileSync(
			'npx',
			[
				'--yes',
				PLAYGROUND_CLI,
				'run-blueprint',
				'--php=8.1',
				'--wp=7.2',
				`--mount=${ root }:/wordpress/wp-content/plugins/cortext`,
				`--mount=${ temp }:/samples`,
				`--blueprint=${ blueprint }`,
			],
			{ stdio: 'inherit' }
		);

		const library = JSON.parse(
			fs.readFileSync( path.join( out, 'library.json' ), 'utf8' )
		);
		const problems = findProblems( library );
		if ( problems.length ) {
			throw new Error( `The library has ${ problems.join( ', ' ) }` );
		}

		fs.copyFileSync(
			path.join( samples, 'import.php' ),
			path.join( out, 'import.php' )
		);
		const zip = path.join( samples, 'library.zip' );
		fs.rmSync( zip, { force: true } );
		execFileSync( 'zip', [ '-qrX9', zip, '.' ], { cwd: out } );
		fs.writeFileSync(
			path.join( samples, 'version.json' ),
			`${ JSON.stringify(
				{
					version: library.version,
					fingerprint: current,
					import: sha256(
						fs.readFileSync( path.join( samples, 'import.php' ) )
					),
				},
				null,
				'\t'
			) }\n`
		);
		const size = ( fs.statSync( zip ).size / 1e6 ).toFixed( 1 );
		console.log( `Made playground/samples/library.zip (${ size } MB).` );
	} finally {
		fs.rmSync( temp, { recursive: true, force: true } );
	}
}

function check( root ) {
	const made = JSON.parse(
		fs.readFileSync(
			path.join( root, 'playground/samples/version.json' ),
			'utf8'
		)
	);
	const importer = sha256(
		fs.readFileSync( path.join( root, 'playground/samples/import.php' ) )
	);
	if (
		made.fingerprint !== fingerprint( root ) ||
		made.import !== importer
	) {
		throw new Error(
			`The samples or their import changed since the demo's library was made. Run \`${ COMMAND }\` and commit playground/samples.`
		);
	}
	console.log( "The demo's library has the current samples." );
}

if ( process.argv[ 1 ] === fileURLToPath( import.meta.url ) ) {
	const root = path.resolve( path.dirname( process.argv[ 1 ] ), '..' );
	try {
		( process.argv.includes( '--check' ) ? check : build )( root );
	} catch ( error ) {
		console.error( error.message );
		process.exit( 1 );
	}
}
