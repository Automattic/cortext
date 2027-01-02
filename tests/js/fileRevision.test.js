import { act, render } from '@testing-library/react';
import apiFetch from '@wordpress/api-fetch';
import { store as coreStore } from '@wordpress/core-data';
import { createRegistry, RegistryProvider } from '@wordpress/data';

import {
	DOCUMENT_CHANGED_EVENT,
	registerFileRevisionMiddleware,
	savedDocumentId,
} from '../../src/folder/fileRevision';
import OpenEditor, {
	getEditedDocument,
	isUnansweredSave,
	noteUnanswered,
	noteUpToDate,
} from '../../src/folder/openEditors';

const PATH = '/wp/v2/crtxt_documents/7';
const ENTITY = [ 'postType', 'crtxt_document' ];

const documentWith = ( { title = 'Title', content = 'Old', meta } = {} ) => {
	const values = { icon: '', 'field-1': '', 'field-2': '', ...meta };
	return {
		id: 7,
		title: { raw: title },
		content: { raw: content },
		meta: values,
		cortext_fingerprint: `${ title } ${ content }`,
		cortext_seen: {
			title: `v ${ title }`,
			content: `v ${ content }`,
			...Object.fromEntries(
				Object.entries( values ).map( ( [ key, value ] ) => [
					`meta.${ key }`,
					`v ${ value }`,
				] )
			),
		},
	};
};

describe( 'saving a document that is open', () => {
	let registry;
	let sent;
	let answer;
	let view;

	const receive = ( record ) =>
		act( () => {
			registry
				.dispatch( coreStore )
				.receiveEntityRecords( ...ENTITY, [ record ], undefined, true );
		} );
	const save = ( data, path = PATH ) =>
		apiFetch( { path, method: 'PUT', data } );

	beforeAll( () => {
		registerFileRevisionMiddleware();
		apiFetch.setFetchHandler( async ( { data } ) => {
			sent.push( data );
			return answer( data );
		} );
	} );

	beforeEach( () => {
		sent = [];
		answer = () => documentWith();
		registry = createRegistry();
		registry.register( coreStore );
		registry.dispatch( coreStore ).addEntities( [
			{
				kind: 'postType',
				name: 'crtxt_document',
				baseURL: '/wp/v2/crtxt_documents',
				rawAttributes: [ 'title', 'content' ],
				mergedEdits: { meta: true },
			},
		] );
		receive( documentWith() );
		view = render(
			<RegistryProvider value={ registry }>
				<OpenEditor postId={ 7 } />
			</RegistryProvider>
		);
	} );

	afterEach( () => {
		noteUpToDate( registry, 7 );
		view.unmount();
	} );

	it( 'sends only what changed, with the version it started from', async () => {
		await save( {
			title: 'Mine',
			content: 'Old',
			meta: { icon: 'star', 'field-1': '', 'field-2': '' },
		} );
		expect( sent ).toEqual( [
			{
				title: 'Mine',
				meta: { icon: 'star' },
				cortext_seen: { title: 'v Title', 'meta.icon': 'v ' },
			},
		] );
	} );

	it( 'goes on from what each save stored', async () => {
		answer = () => documentWith( { title: 'One' } );
		await save( { title: 'One' } );
		await save( { title: 'Two' } );
		expect( sent[ 1 ].cortext_seen ).toEqual( { title: 'v One' } );
	} );

	it( 'keeps the version of the text being edited when a list brings a newer one', async () => {
		act( () => {
			registry
				.dispatch( coreStore )
				.editEntityRecord( ...ENTITY, 7, { content: 'Mine' } );
		} );
		receive( documentWith( { title: 'Newer', content: 'Newer' } ) );
		await save( { title: 'Newest', content: 'Mine' } );
		expect( sent[ 0 ].cortext_seen ).toEqual( {
			title: 'v Newer',
			content: 'v Old',
		} );
	} );

	it( "doesn't put back a property that was saved after the icon was picked", async () => {
		answer = () => documentWith( { meta: { 'field-1': 'Ada' } } );
		await save( { meta: { 'field-1': 'Ada' } } );
		await save( { meta: { icon: 'star', 'field-1': '', 'field-2': '' } } );
		expect( sent[ 1 ].meta ).toEqual( { icon: 'star' } );

		// On its own, it can go back to what it was.
		await save( { meta: { 'field-1': '' } } );
		expect( sent[ 2 ].meta ).toEqual( { 'field-1': '' } );
	} );

	it.each( [
		[
			'a person',
			{ 'field-1': [ 1 ], 'person-guests-1': null },
			{ 'field-1': [ 1, 2 ], 'person-guests-1': null },
		],
		[
			'a place',
			{ 'field-1': 'Paris', 'place-coords-1': '48.8,2.3' },
			{ 'field-1': 'Lyon', 'place-coords-1': '45.7,4.8' },
		],
	] )( 'sets %s back to an earlier value', async ( name, first, second ) => {
		receive( documentWith( { meta: first } ) );
		answer = ( { meta } ) =>
			documentWith( { meta: { ...first, ...meta } } );
		await save( { meta: second } );
		await save( { meta: first } );
		expect( sent[ 1 ].meta ).toMatchObject( {
			'field-1': first[ 'field-1' ],
		} );
	} );

	it( "sends all of a place when part of it changes, and none of it when it's old", async () => {
		const paris = { 'field-1': 'Paris', 'place-coords-1': '48.8,2.3' };
		const louvre = { ...paris, 'field-1': 'Louvre' };
		const lyon = { 'field-1': 'Lyon', 'place-coords-1': '45.7,4.8' };
		receive( documentWith( { meta: paris } ) );
		answer = ( { meta } ) => documentWith( { meta: { ...lyon, ...meta } } );
		await save( { meta: louvre } );
		expect( sent[ 0 ].meta ).toEqual( louvre );

		await save( { meta: lyon } );
		await save( { meta: { icon: 'star', ...louvre } } );
		expect( sent[ 2 ].meta ).toEqual( { icon: 'star' } );
	} );

	it( 'sends a changed property before the icon, and not the icon if that one is refused', async () => {
		const mixed = {
			title: 'Mine',
			meta: { icon: 'star', 'field-1': 'Lyon', 'field-2': '' },
		};
		receive(
			documentWith( {
				meta: { icon: '', 'field-1': 'Paris', 'field-2': '' },
			} )
		);
		answer = ( { meta } ) => documentWith( { meta } );
		await save( mixed );
		expect( sent ).toMatchObject( [
			{ meta: { 'field-1': 'Lyon' } },
			{ title: 'Mine', meta: { icon: 'star' } },
		] );
		expect( sent[ 1 ].meta ).toEqual( { icon: 'star' } );

		sent.length = 0;
		answer = () => {
			throw { code: 'cortext_document_changed', data: { status: 409 } };
		};
		await expect(
			save( { meta: { icon: 'moon', 'field-1': 'Rome' } } )
		).rejects.toMatchObject( { code: 'cortext_document_changed' } );
		expect( sent ).toHaveLength( 1 );
	} );

	it( "doesn't send the properties on their own when nothing changed", async () => {
		const meta = { icon: 'star', 'field-1': 'Paris', 'field-2': '' };
		receive( documentWith( { meta } ) );
		await save( { meta } );
		expect( sent ).toHaveLength( 1 );
		expect( sent[ 0 ].meta ).toEqual( meta );
	} );

	it( 'keeps the whole document in an autosave', async () => {
		await save( { title: 'Title', content: 'New' }, `${ PATH }/autosaves` );
		expect( sent[ 0 ] ).toMatchObject( {
			title: 'Title',
			content: 'New',
			cortext_seen: { title: 'v Title', content: 'v Old' },
		} );
	} );

	it( 'reports a save that was refused', async () => {
		const listener = jest.fn();
		window.addEventListener( DOCUMENT_CHANGED_EVENT, listener );
		const error = {
			code: 'cortext_document_changed',
			data: { status: 409 },
		};
		answer = () => Promise.reject( error );
		await expect( save( { meta: { 'field-1': 'Ada' } } ) ).rejects.toBe(
			error
		);
		window.removeEventListener( DOCUMENT_CHANGED_EVENT, listener );
		expect( listener.mock.calls[ 0 ][ 0 ].detail ).toEqual( {
			id: 7,
			meta: { 'field-1': 'Ada' },
		} );
	} );

	it( 'keeps the version of what is left unsaved in a closed document', async () => {
		act( () => {
			registry
				.dispatch( coreStore )
				.editEntityRecord( ...ENTITY, 7, { title: 'Mine' } );
		} );
		view.unmount();
		receive( documentWith( { title: 'Newer' } ) );
		expect( getEditedDocument( 7 ).cortext_seen.title ).toBe( 'v Title' );
	} );

	it( 'keeps one copy of a save that is sent again and again without an answer', () => {
		let reads = 0;
		for ( let tries = 0; tries < 3; tries++ ) {
			noteUnanswered( 7, {
				get content() {
					reads++;
					return 'Mine';
				},
			} );
		}
		reads = 0;

		// Looks through every copy, since none has this text.
		const isOwn = isUnansweredSave(
			registry,
			documentWith( { content: 'Newer' } )
		);

		expect( isOwn ).toBe( false );
		expect( reads ).toBe( 1 );
	} );

	it( 'leaves other requests alone', async () => {
		await save( { title: 'Mine' }, '/wp/v2/crtxt_documents/8' );
		await save( { title: 'Mine' }, '/wp/v2/crtxt_fields/7' );
		expect( sent ).toEqual( [ { title: 'Mine' }, { title: 'Mine' } ] );
	} );
} );

it( 'tells the saves of a document from other requests', () => {
	expect( savedDocumentId( { path: PATH, method: 'PUT' } ) ).toBe( 7 );
	expect(
		savedDocumentId( { path: `${ PATH }/autosaves`, method: 'POST' } )
	).toBe( 7 );
	expect(
		savedDocumentId( {
			path: '/wp/v2/crtxt_templates/9',
			method: 'PUT',
		} )
	).toBe( 9 );
	expect( savedDocumentId( { path: PATH } ) ).toBeNull();
	expect( savedDocumentId( { path: PATH, method: 'DELETE' } ) ).toBeNull();
} );
