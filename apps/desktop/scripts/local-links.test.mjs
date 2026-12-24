import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import localLinksModule from '../lib/local-links.js';

const {
	installAttachmentDownloads,
	isAttachmentUrl,
	isDocumentLinkUrl,
	isOpenable,
	uniqueSavePath,
} = localLinksModule;
const RUNTIME_ORIGIN = 'http://127.0.0.1:43123';

test( 'attachments are runtime uploads only', () => {
	assert.equal(
		isAttachmentUrl(
			`${ RUNTIME_ORIGIN }/wp-content/uploads/2026/12/a.pdf`,
			RUNTIME_ORIGIN
		),
		true
	);
	assert.equal(
		isAttachmentUrl(
			'https://example.com/wp-content/uploads/a.pdf',
			RUNTIME_ORIGIN
		),
		false
	);
	assert.equal(
		isAttachmentUrl( `${ RUNTIME_ORIGIN }/wp-json/`, RUNTIME_ORIGIN ),
		false
	);
} );

test( 'document links are runtime permalinks only', () => {
	assert.equal(
		isDocumentLinkUrl(
			`${ RUNTIME_ORIGIN }/?crtxt_document=library/music-catalog`,
			RUNTIME_ORIGIN
		),
		true
	);
	assert.equal(
		isDocumentLinkUrl(
			`${ RUNTIME_ORIGIN }/?crtxt_document=library%2Fmusic-catalog#tracks`,
			RUNTIME_ORIGIN
		),
		true
	);
	for ( const url of [
		'/?crtxt_document=notes&page=2',
		'/?page=2&crtxt_document=notes',
		'/?crtxt_document=notes&crtxt_document=other',
		'/?crtxt_document[]=notes',
		'/?crtxt_document=',
		'/?post_type=crtxt_document&crtxt_document=',
		'/?p=12&post_type=crtxt_document&crtxt_document=',
		'/?name=notes&post_type=crtxt_document&crtxt_document=',
		'/wp-admin/?crtxt_document=notes',
		'/index.php?crtxt_document=notes',
	] ) {
		assert.equal(
			isDocumentLinkUrl( `${ RUNTIME_ORIGIN }${ url }`, RUNTIME_ORIGIN ),
			false,
			url
		);
	}
	assert.equal(
		isDocumentLinkUrl(
			'https://example.com/?crtxt_document=notes',
			RUNTIME_ORIGIN
		),
		false
	);
	assert.equal(
		isDocumentLinkUrl(
			`${ RUNTIME_ORIGIN }/wp-admin/admin.php?page=cortext`,
			RUNTIME_ORIGIN
		),
		false
	);
} );

test( 'only documents and media open; scripts and pages never run', () => {
	for ( const name of [ 'a.pdf', 'b.JPG', 'c.docx', 'd.mp4' ] ) {
		assert.equal( isOpenable( name ), true, name );
	}
	for ( const name of [ 'a.js', 'b.html', 'c.svg', 'd.zip', 'e', 'f.exe' ] ) {
		assert.equal( isOpenable( name ), false, name );
	}
} );

test( 'saves never overwrite an earlier download', () => {
	const dir = fs.mkdtempSync( path.join( os.tmpdir(), 'cortext-links-' ) );
	try {
		assert.equal(
			uniqueSavePath( dir, 'report.pdf' ),
			path.join( dir, 'report.pdf' )
		);
		fs.writeFileSync( path.join( dir, 'report.pdf' ), '' );
		fs.writeFileSync( path.join( dir, 'report (1).pdf' ), '' );
		assert.equal(
			uniqueSavePath( dir, 'report.pdf' ),
			path.join( dir, 'report (2).pdf' )
		);
		assert.equal(
			uniqueSavePath( dir, '../escape.pdf' ),
			path.join( dir, 'escape.pdf' )
		);
	} finally {
		fs.rmSync( dir, { recursive: true, force: true } );
	}
} );

function setUp() {
	const dir = fs.mkdtempSync( path.join( os.tmpdir(), 'cortext-links-' ) );
	const session = new EventEmitter();
	const opened = [];
	const revealed = [];
	installAttachmentDownloads( session, {
		runtimeOrigin: RUNTIME_ORIGIN,
		downloadsDir: () => dir,
		openPath: async ( filePath ) => {
			opened.push( filePath );
			return '';
		},
		showItemInFolder: ( filePath ) => revealed.push( filePath ),
	} );
	return { dir, session, opened, revealed };
}

function download( session, url, filename ) {
	const event = {
		defaultPrevented: false,
		preventDefault() {
			this.defaultPrevented = true;
		},
	};
	const item = new EventEmitter();
	Object.assign( item, {
		getURL: () => url,
		getFilename: () => filename,
		setSavePath( savePath ) {
			this.savePath = savePath;
		},
	} );
	session.emit( 'will-download', event, item );
	return { event, item };
}

test( 'a finished document opens, anything else is revealed', async () => {
	const { dir, session, opened, revealed } = setUp();
	try {
		const pdf = download(
			session,
			`${ RUNTIME_ORIGIN }/wp-content/uploads/a.pdf`,
			'a.pdf'
		);
		assert.equal( pdf.item.savePath, path.join( dir, 'a.pdf' ) );
		pdf.item.emit( 'done', {}, 'completed' );

		const script = download(
			session,
			`${ RUNTIME_ORIGIN }/wp-content/uploads/b.js`,
			'b.js'
		);
		script.item.emit( 'done', {}, 'completed' );
		await new Promise( ( resolve ) => setImmediate( resolve ) );

		assert.deepEqual( opened, [ path.join( dir, 'a.pdf' ) ] );
		assert.deepEqual( revealed, [ path.join( dir, 'b.js' ) ] );
	} finally {
		fs.rmSync( dir, { recursive: true, force: true } );
	}
} );

test( 'an interrupted download leaves no partial file', async () => {
	const { dir, session, opened } = setUp();
	try {
		const { item } = download(
			session,
			`${ RUNTIME_ORIGIN }/wp-content/uploads/a.pdf`,
			'a.pdf'
		);
		fs.writeFileSync( item.savePath, 'partial' );
		item.emit( 'done', {}, 'interrupted' );
		await new Promise( ( resolve ) => setTimeout( resolve, 20 ) );

		assert.equal( fs.existsSync( item.savePath ), false );
		assert.deepEqual( opened, [] );
	} finally {
		fs.rmSync( dir, { recursive: true, force: true } );
	}
} );

test( 'downloads from other origins are refused', () => {
	const { dir, session } = setUp();
	try {
		const { event, item } = download(
			session,
			'https://example.com/a.pdf',
			'a.pdf'
		);
		assert.equal( event.defaultPrevented, true );
		assert.equal( item.savePath, undefined );
	} finally {
		fs.rmSync( dir, { recursive: true, force: true } );
	}
} );
