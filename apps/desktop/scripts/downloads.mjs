#!/usr/bin/env node
// Every file the desktop build downloads, with the hash it must have. The build
// stops on any other hash. "Update a download" in apps/desktop/README.md
// explains how to change one.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

export const WP_VERSION = '7.2';
const SQLITE_PLUGIN_VERSION = '3.2.1';
// runtime/mcp/message.php uses the adapter's own classes, so check it when
// changing this.
const MCP_ADAPTER_VERSION = '0.7.4';
const WP_CLI_VERSION = '3.0.1';
export const PHP_VERSION = '8.5.14';
export const SPC_VERSION = '2.8.5';
export const FRANKENPHP_VERSION = '1.12.2';
export const CADDY_VERSION = '2.11.3';

const SPC_URL = `https://github.com/crazywhalecc/static-php-cli/releases/download/${ SPC_VERSION }`;
const FRANKENPHP_URL = `https://github.com/php/frankenphp/releases/download/v${ FRANKENPHP_VERSION }`;
const CADDY_URL = `https://github.com/caddyserver/caddy/releases/download/v${ CADDY_VERSION }`;
// Libraries that static-php-cli publishes already compiled.
const PREBUILT_URL =
	'https://github.com/static-php/hosted/releases/download/2026.2.17';

export const WORDPRESS = {
	url: `https://wordpress.org/wordpress-${ WP_VERSION }.zip`,
	sha256: '1c2cc8b25bf47aedc0bf5efcdd3188280cadab326ef40f2f90f84940517889a7',
};

export const SQLITE_PLUGIN = {
	url: `https://downloads.wordpress.org/plugin/sqlite-database-integration.${ SQLITE_PLUGIN_VERSION }.zip`,
	sha256: '931fb6767b8296e69eb6e681725f4b194cc7faabb9b0976150553d14277bf798',
};

export const MCP_ADAPTER = {
	url: `https://downloads.wordpress.org/plugin/mcp-adapter.${ MCP_ADAPTER_VERSION }.zip`,
	sha256: '60d0b724a97690823324cb2251259dfa855bfeb51edc3f97c8a4e2eefc310cc9',
};

export const WP_CLI = {
	url: `https://github.com/wp-cli/wp-cli/releases/download/v${ WP_CLI_VERSION }/wp-cli-${ WP_CLI_VERSION }.phar`,
	sha256: '9fa301a5a49818abc77f5a0c70656978487cefc53150c1abc3ac2562d733a161',
};

// static-php-cli, by release file name.
export const SPC = {
	'spc-macos-aarch64.tar.gz': {
		url: `${ SPC_URL }/spc-macos-aarch64.tar.gz`,
		sha256: 'acf2f25d56d0cbf8e65aa82e5054fef555f7be7c5c38046c6e0819f266d83225',
	},
	'spc-macos-x86_64.tar.gz': {
		url: `${ SPC_URL }/spc-macos-x86_64.tar.gz`,
		sha256: 'e8b798048f62ca4960764196543b60ae703f7174aa418824cf542aeec1d2cd6a',
	},
	'spc-windows-x64.exe': {
		url: `${ SPC_URL }/spc-windows-x64.exe`,
		sha256: '425b54ab857e21409c1fd9b818899ffebabd1e2817ef0a0ed5ae8a3d9f5b463b',
	},
};

export const PHP_SOURCE = {
	url: `https://www.php.net/distributions/php-${ PHP_VERSION }.tar.xz`,
	sha256: '1aa2b57cb65747377cb76c54c21780b6fb5b1906af431f8e2812e5ab3435e17e',
};

// What PHP is compiled with on macOS, by static-php-cli source name.
export const PHP_LIBRARY_SOURCES = {
	'ext-zip': {
		url: 'https://pecl.php.net/get/zip-1.22.8.tgz',
		sha256: '9fab1f8653d40249bd433ad2c3ca02431f9a5ab06d50f988c8ec53fc6a846eef',
	},
	libxml2: {
		url: 'https://download.gnome.org/sources/libxml2/2.15/libxml2-2.15.4.tar.xz',
		sha256: '98087fd181d9070724f3fbc65c7377db03038eb92bd882374daff44940138821',
	},
	curl: {
		url: 'https://github.com/curl/curl/releases/download/curl-8_24_0/curl-8.24.0.tar.xz',
		sha256: 'fc2186817a3966cc99567da5d7284bcd5ed0538d654a634f666ebeeeebe4b174',
	},
	openssl: {
		url: 'https://github.com/openssl/openssl/releases/download/openssl-3.5.10/openssl-3.5.10.tar.gz',
		sha256: '809c73022dfbda5dc7c6c6908cb838d59cbbace61c02f4e6b5cbf0b3c456ca03',
	},
	sqlite: {
		url: 'https://www.sqlite.org/2026/sqlite-autoconf-3540100.tar.gz',
		sha256: '926ef8d3eab93fbf6e06011901273eec076b25594a4e1cdadd50c987f4f6d64e',
	},
	libzip: {
		url: 'https://github.com/nih-at/libzip/releases/download/v1.12.1/libzip-1.12.1.tar.xz',
		sha256: 'c40062022a1963c80573d48f6070792297cecd7c6bffe3aefcac0d8b9bee8913',
	},
	libjpeg: {
		url: 'https://github.com/libjpeg-turbo/libjpeg-turbo/releases/download/3.2.2/libjpeg-turbo-3.2.2.tar.gz',
		sha256: '6d47c2b56790451c118a7a5d6a905c7a0f0ca51ba7adeaf5321f576d95ed385a',
	},
};

// static-php-cli unpacks this inside PHP's source even when it isn't used. It has
// no releases, so pin a commit.
export const MICRO_SOURCE = {
	url: 'https://github.com/static-php/phpmicro/archive/fb6d497b6f4cf138ee3851a30c905d64b7b19aed.tar.gz',
	sha256: '810548718d9e54e8003f569b393399bdb4adf3a6bc59ef9af55b6f6931b34215',
};

// Only for runtime experiments with an object cache.
export const APCU_SOURCE = {
	url: 'https://pecl.php.net/get/apcu-5.2.0.tgz',
	sha256: '3ee4330c8405c30f2befa8af0824d634cd8a08abf0393f999a56d2e44069281b',
};

function prebuilt( arch, hashes ) {
	return Object.fromEntries(
		Object.entries( hashes ).map( ( [ name, sha256 ] ) => [
			name,
			{ url: `${ PREBUILT_URL }/${ name }-${ arch }-darwin.txz`, sha256 },
		] )
	);
}

export const PHP_PREBUILT_LIBRARIES = {
	aarch64: prebuilt( 'aarch64', {
		bzip2: 'be0d57cdf4752b857d42a670af7793629c1ef7a51f61020be8631b30b6985099',
		libiconv:
			'a5730f0b96f861ea92dd9df23785600bfc930239d59710c8fe50f67acb210a7f',
		libpng: '179ff2271af74aff070133702b3fb2aa6d357d2b0eafe2f55be80d3b10198742',
		libwebp:
			'34574d2506c0ff36782e1a78bfe18429a4b6ef4645a2b364255e12dcb41ee7af',
		'pkg-config':
			'7541c2f775e6a535acb47c8bab0a60d4c4c13eb62d09df334b21fecedd71a21e',
		zlib: 'b769fca873f99ddf71803911a2dec8bff3d421fd90417fb99356f8717c46bac4',
	} ),
	x86_64: prebuilt( 'x86_64', {
		bzip2: '45835de8a177f1d5e9c2d80a6e0aacd843a112ed6d9f702f2613439121127cb1',
		libiconv:
			'7d29c52a9920c21c68354df5a447ccc9ff3b531e62e184846d7f1edc885a2961',
		libpng: '3e959066629e61b73f060d32270b20cb83de1e572dd48394df210092e5f76305',
		libwebp:
			'7a31b9be9fae2c67317f42c3ee6924495c3f20d9965fa26e983399e9854262fd',
		'pkg-config':
			'06c2f33c89c113226b86fdcd559dfc3f3747b1c5bfc0fffab91a66e803456290',
		zlib: 'f94c46c656172b951f17a9c21faa2fd0debfcf7dc4950bda8e899eb41537e694',
	} ),
};

// Runtimes for experiments. The app doesn't ship them.
export const FRANKENPHP = {
	'mac-arm64': {
		url: `${ FRANKENPHP_URL }/frankenphp-mac-arm64`,
		sha256: '41fdac3397b3e1c503e1fe9c0beaa00713f8c223c14ef155376bdd2de2b2fd95',
	},
	'mac-x86_64': {
		url: `${ FRANKENPHP_URL }/frankenphp-mac-x86_64`,
		sha256: '8ff9e76de4f2a461027090e7882518b853d3b856be20c6d27bc6bbe0c9b4b944',
	},
};
export const CADDY = {
	mac_arm64: {
		url: `${ CADDY_URL }/caddy_${ CADDY_VERSION }_mac_arm64.tar.gz`,
		sha256: 'b37757be82ef630dddf359e6f1685731a1c657576ce80c469e0e3e6a8fb49e9d',
	},
	mac_amd64: {
		url: `${ CADDY_URL }/caddy_${ CADDY_VERSION }_mac_amd64.tar.gz`,
		sha256: '9e6f08758f2a4677d0f3acd3e3ccc541b0475217800325b5e5f4ef56668e4c88',
	},
};

export function allDownloads() {
	return [
		WORDPRESS,
		SQLITE_PLUGIN,
		MCP_ADAPTER,
		WP_CLI,
		PHP_SOURCE,
		MICRO_SOURCE,
		APCU_SOURCE,
		...[
			SPC,
			PHP_LIBRARY_SOURCES,
			PHP_PREBUILT_LIBRARIES.aarch64,
			PHP_PREBUILT_LIBRARIES.x86_64,
			FRANKENPHP,
			CADDY,
		].flatMap( Object.values ),
	];
}

async function download( url, dest ) {
	await promisify( execFile )( 'curl', [
		'--fail',
		'--remove-on-error',
		'--silent',
		'--show-error',
		'--location',
		'--proto',
		'=https',
		'--retry',
		'3',
		'--output',
		dest,
		url,
	] );
}

export function checkHash( { url, sha256 }, file ) {
	const actual = createHash( 'sha256' )
		.update( readFileSync( file ) )
		.digest( 'hex' );
	if ( actual !== sha256 ) {
		throw new Error(
			`${ url } doesn't match its pinned hash.\n  Expected ${ sha256 }\n  Got      ${ actual }`
		);
	}
}

// Return the path to a verified copy of a download. Cached copies are checked
// on every build too.
export async function fetchPinned( pinned, dir, get = download ) {
	const file = resolve( dir, basename( pinned.url ) );
	if ( ! existsSync( file ) ) {
		console.log( `[download] ${ pinned.url }` );
		mkdirSync( dir, { recursive: true } );
		await get( pinned.url, file );
	}
	try {
		checkHash( pinned, file );
	} catch ( error ) {
		rmSync( file, { force: true } );
		throw error;
	}
	return file;
}

if (
	process.argv[ 1 ] &&
	resolve( process.argv[ 1 ] ) === fileURLToPath( import.meta.url )
) {
	const dir = resolve( tmpdir(), `cortext-downloads-${ process.pid }` );
	const results = await Promise.allSettled(
		allDownloads().map( ( pinned ) => fetchPinned( pinned, dir ) )
	);
	rmSync( dir, { recursive: true, force: true } );
	const failed = results.filter( ( { reason } ) => reason );
	failed.forEach( ( { reason } ) => console.error( reason.message ) );
	if ( failed.length ) {
		process.exitCode = 1;
	} else {
		console.log( 'Every download matches its pinned hash.' );
	}
}
