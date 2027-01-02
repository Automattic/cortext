// Uploads Markdown files for the server to import: a ZIP, or loose files and
// folders sent one after another as if they were a single file. The server
// unpacks them a few seconds per request, says what's in them, and makes the
// documents once asked to, again a few seconds per request.

import apiFetch from '@wordpress/api-fetch';
import { __ } from '@wordpress/i18n';

import { retrying } from './notionExport';

const IMPORTS_PATH = '/cortext/v1/markdown/imports';

const ZIP = /\.zip$/i;
const MARKDOWN = /\.(?:md|markdown)$/i;

/**
 * The import this person has open on the server, or null.
 *
 * @return {Promise<Object|null>} Its state.
 */
export function currentImport() {
	return apiFetch( { path: `${ IMPORTS_PATH }/current` } );
}

/**
 * Forgets an import and its files. Documents it already made stay.
 *
 * @param {string} id Import id.
 * @return {Promise} Resolves once it's gone.
 */
export function discardImport( id ) {
	return retrying( () =>
		apiFetch( { path: `${ IMPORTS_PATH }/${ id }`, method: 'DELETE' } )
	);
}

/**
 * The files someone picked, each with the folder it's in.
 *
 * @param {Iterable<File>} files Files from an input or a drop.
 * @return {Array<{path: string, file: File}>} Files.
 */
export function pickedFiles( files ) {
	return Array.from( files ?? [], ( file ) => ( {
		path: file.webkitRelativePath || file.name,
		file,
	} ) );
}

/**
 * What's in a dropped entry: the file itself, or everything in the folder but
 * hidden files, which hold an app's settings and never a document.
 *
 * @param {Object} entry `FileSystemEntry`.
 * @return {Promise<Array<{path: string, file: File}>>} Files.
 */
async function filesIn( entry ) {
	if ( entry.name.startsWith( '.' ) ) {
		return [];
	}
	if ( entry.isFile ) {
		const file = await new Promise( ( resolve, reject ) =>
			entry.file( resolve, reject )
		);
		return [ { path: entry.fullPath.replace( /^\//, '' ), file } ];
	}
	const reader = entry.createReader();
	const files = [];
	while ( true ) {
		// It gives a folder's entries in batches, then an empty one.
		const batch = await new Promise( ( resolve, reject ) =>
			reader.readEntries( resolve, reject )
		);
		if ( ! batch.length ) {
			return files;
		}
		for ( const child of batch ) {
			files.push( ...( await filesIn( child ) ) );
		}
	}
}

/**
 * The files in a drop, folders included. Call it while the drop event is
 * being handled: the browser takes its contents away right after.
 *
 * @param {DataTransfer} dataTransfer What was dropped.
 * @return {Promise<Array<{path: string, file: File}>>} Files.
 */
export function droppedFiles( dataTransfer ) {
	const entries = Array.from( dataTransfer.items ?? [], ( item ) =>
		item.webkitGetAsEntry?.()
	).filter( Boolean );
	return entries.length
		? Promise.all( entries.map( filesIn ) ).then( ( all ) => all.flat() )
		: Promise.resolve( pickedFiles( dataTransfer.files ) );
}

/**
 * Uploads and unpacks Markdown files.
 *
 * @param {Array<{path: string, file: File}>} files      What to import.
 * @param {Function}                          onProgress Called with `{ id,
 *                                                       phase: 'uploading',
 *                                                       sent, total }` before
 *                                                       each chunk, then with
 *                                                       `{ id, phase:
 *                                                       'unpacking' }`.
 * @param {Function}                          isStopped  Whether to stop
 *                                                       before the next
 *                                                       request.
 * @return {Promise<{id: string, summary: Object}|null>} The import's id and
 *         what's in the files, or null when stopped.
 */
export async function uploadMarkdown( files, onProgress, isStopped ) {
	const zips = files.filter(
		( { path } ) => ZIP.test( path ) && ! path.includes( '/' )
	);
	if ( zips.length && files.length > 1 ) {
		throw new Error(
			__(
				'Import one ZIP at a time, without other files next to it.',
				'cortext'
			)
		);
	}
	if (
		! zips.length &&
		! files.some( ( { path } ) => MARKDOWN.test( path ) )
	) {
		throw new Error(
			__(
				'There are no Markdown files here. Choose a ZIP, or files that end in .md.',
				'cortext'
			)
		);
	}

	const contents = new window.Blob( files.map( ( { file } ) => file ) );
	const total = contents.size;
	const { id, chunk_size: chunkSize } = await apiFetch( {
		path: IMPORTS_PATH,
		method: 'POST',
		data: zips.length
			? { name: files[ 0 ].file.name, size: total }
			: {
					files: files.map( ( { path, file } ) => ( {
						path,
						size: file.size,
					} ) ),
			  },
	} );

	for ( let offset = 0; offset < total; offset += chunkSize ) {
		if ( isStopped() ) {
			await discardImport( id );
			return null;
		}
		onProgress( { id, phase: 'uploading', sent: offset, total } );
		const body = new window.FormData();
		body.append( 'offset', String( offset ) );
		body.append( 'chunk', contents.slice( offset, offset + chunkSize ) );
		await retrying( () =>
			apiFetch( {
				path: `${ IMPORTS_PATH }/${ id }/chunks`,
				method: 'POST',
				body,
			} )
		);
	}

	onProgress( { id, phase: 'unpacking' } );
	while ( ! isStopped() ) {
		const response = await retrying( () =>
			apiFetch( {
				path: `${ IMPORTS_PATH }/${ id }/unpack`,
				method: 'POST',
			} )
		);
		if ( response.status === 'ready' ) {
			return { id, summary: response.summary };
		}
	}
	await discardImport( id );
	return null;
}

/**
 * Makes the documents. What was made stays when it stops halfway, and
 * calling it again goes on from there.
 *
 * @param {string}   id             Import id.
 * @param {boolean}  withProperties Whether what the files say at their top
 *                                  comes in too. One that goes on keeps what
 *                                  it started with.
 * @param {Function} onProgress     Called with the server's progress after
 *                                  each request.
 * @param {Function} isStopped      Whether to stop before the next request.
 */
export async function runMarkdownImport(
	id,
	withProperties,
	onProgress,
	isStopped
) {
	while ( ! isStopped() ) {
		const { status, progress } = await retrying( () =>
			apiFetch( {
				path: `${ IMPORTS_PATH }/${ id }/import`,
				method: 'POST',
				data: { properties: withProperties },
			} )
		);
		onProgress( progress );
		if ( status === 'done' ) {
			return;
		}
	}
	await discardImport( id );
}

/**
 * How far along an import is, out of 100. Each document is made first and
 * filled in later, so each counts as two halves.
 *
 * @param {Object} progress       The server's progress.
 * @param {string} progress.phase What it's doing.
 * @param {number} progress.at    How many documents it did.
 * @param {number} progress.total How many there are.
 * @return {number} Percentage.
 */
export function percentDone( { phase, at, total } ) {
	const half = total ? ( 50 * Math.min( at, total ) ) / total : 0;
	switch ( phase ) {
		case 'match':
			return 0;
		case 'create':
			return Math.round( half );
		case 'properties':
			return 50;
		case 'write':
			return Math.round( 50 + half );
		default:
			return 100;
	}
}
