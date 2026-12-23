const fs = require( 'fs' );
const path = require( 'path' );
const { hasOrigin } = require( './runtime-session' );

const UPLOADS_PATH = '/wp-content/uploads/';

// Types the system app shows without running anything. The desktop admin can
// upload scripts and HTML (`unfiltered_html`), and opening those would run
// them, so everything else is only revealed in Finder or Explorer.
const OPENABLE_EXTENSIONS = new Set( [
	// Documents.
	'pdf',
	'txt',
	'csv',
	'md',
	'rtf',
	'doc',
	'docx',
	'xls',
	'xlsx',
	'ppt',
	'pptx',
	'odt',
	'ods',
	'odp',
	'pages',
	'numbers',
	'key',
	// Images.
	'jpg',
	'jpeg',
	'png',
	'gif',
	'webp',
	'avif',
	'heic',
	'heif',
	'bmp',
	'tif',
	'tiff',
	// Audio.
	'mp3',
	'm4a',
	'wav',
	'ogg',
	'flac',
	'aac',
	// Video.
	'mp4',
	'm4v',
	'mov',
	'webm',
] );

function isAttachmentUrl( url, runtimeOrigin ) {
	if ( ! hasOrigin( url, runtimeOrigin ) ) {
		return false;
	}
	return new URL( url ).pathname.startsWith( UPLOADS_PATH );
}

// Document permalinks, as `get_permalink()` writes them on desktop. The site
// redirects them to the document in the app.
function isDocumentLinkUrl( url, runtimeOrigin ) {
	return (
		hasOrigin( url, runtimeOrigin ) &&
		new URL( url ).searchParams.has( 'crtxt_document' )
	);
}

// The path the page asks to show in its folder, from the notice about a file
// too large to copy, or null for any other address.
function pathToShow( url, runtimeOrigin ) {
	return hasOrigin( url, runtimeOrigin )
		? new URL( url ).searchParams.get( 'cortext_show_in_folder' )
		: null;
}

function isOpenable( filePath ) {
	return OPENABLE_EXTENSIONS.has(
		path.extname( filePath ).slice( 1 ).toLowerCase()
	);
}

// `report.pdf`, then `report (1).pdf`, `report (2).pdf`, as browsers do.
function uniqueSavePath( dir, filename ) {
	const { name, ext } = path.parse( path.basename( filename ) );
	let candidate = path.join( dir, name + ext );
	for ( let n = 1; fs.existsSync( candidate ); n++ ) {
		candidate = path.join( dir, `${ name } (${ n })${ ext }` );
	}
	return candidate;
}

function logFailure( error ) {
	console.error( '[cortext-desktop] failed to open attachment:', error );
}

// Saves runtime downloads to the Downloads folder and hands them to the
// system. Downloads from anywhere else are refused.
function installAttachmentDownloads(
	runtimeSession,
	{ runtimeOrigin, downloadsDir, openPath, showItemInFolder }
) {
	runtimeSession.on( 'will-download', ( event, item ) => {
		if ( ! hasOrigin( item.getURL(), runtimeOrigin ) ) {
			event.preventDefault();
			return;
		}
		const savePath = uniqueSavePath( downloadsDir(), item.getFilename() );
		item.setSavePath( savePath );
		item.once( 'done', ( _event, state ) => {
			if ( state !== 'completed' ) {
				fs.promises.rm( savePath, { force: true } ).catch( logFailure );
				return;
			}
			if ( ! isOpenable( savePath ) ) {
				showItemInFolder( savePath );
				return;
			}
			openPath( savePath )
				.then( ( error ) => {
					if ( error ) {
						logFailure( error );
					}
				} )
				.catch( logFailure );
		} );
	} );
}

module.exports = {
	installAttachmentDownloads,
	isAttachmentUrl,
	isDocumentLinkUrl,
	isOpenable,
	pathToShow,
	uniqueSavePath,
};
