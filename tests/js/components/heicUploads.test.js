import { convertHeicUploads } from '../../../src/components/heicUploads';

function mockWp( { mediaFinalize, mediaUpload } = {} ) {
	const queue = [];
	const addItems = jest.fn();
	const render = jest.fn();
	const createAttachment = ( attributes ) => {
		const values = { ...attributes };
		const model = {
			get: ( key ) => values[ key ],
			set: ( next ) => Object.assign( values, next ),
			unset: ( key ) => delete values[ key ],
			fetch: jest.fn( () => Promise.resolve() ),
			destroy: jest.fn( () => queue.splice( queue.indexOf( model ), 1 ) ),
		};
		return model;
	};
	const Attachment = {
		create: jest.fn( createAttachment ),
		get: jest.fn(),
	};
	return {
		queue,
		addItems,
		render,
		Attachment,
		wp: {
			media: { model: { Attachment } },
			mediaUtils: { uploadMedia: jest.fn() },
			uploadMedia: { store: 'upload', MediaUploadProvider: 'provider' },
			element: {
				createElement: ( type, props ) => ( { type, props } ),
				createRoot: () => ( { render } ),
			},
			data: {
				select: () => ( {
					getSettings: () => ( { mediaFinalize, mediaUpload } ),
				} ),
				dispatch: () => ( { addItems } ),
			},
			Uploader: {
				errors: [],
				queue: {
					add: ( model ) => queue.push( model ),
					all: ( test ) => queue.every( test ),
					reset: jest.fn(),
				},
			},
		},
	};
}

function mockUploader( { serverReadsHeic = false } = {} ) {
	let handler;
	return {
		settings: {
			multipart_params: { post_id: '7' },
			...( serverReadsHeic ? {} : { heic_upload_error: true } ),
		},
		bind: jest.fn( ( event, fn ) => {
			handler = fn;
		} ),
		removeFile: jest.fn( ( file ) => {
			file.getNative = () => null;
		} ),
		add( files ) {
			handler( this, files );
		},
	};
}

function pluploadFile( name ) {
	const native = { name, size: 10 };
	return { name, native, getNative: () => native };
}

const nextTick = () => new Promise( ( resolve ) => setTimeout( resolve ) );

describe( 'convertHeicUploads', () => {
	it( 'sends HEIC photos to the converter and leaves other files alone', () => {
		const { wp, addItems } = mockWp( { mediaFinalize: jest.fn() } );
		const uploader = mockUploader();
		convertHeicUploads( wp, uploader );

		const jpeg = pluploadFile( 'one.jpg' );
		const heic = pluploadFile( 'two.HEIC' );
		const png = pluploadFile( 'three.png' );
		const heif = pluploadFile( 'four.heif' );
		const files = [ jpeg, heic, png, heif ];
		uploader.add( files );

		expect( files ).toEqual( [ jpeg, png ] );
		expect( uploader.removeFile.mock.calls ).toEqual( [
			[ heic ],
			[ heif ],
		] );
		expect(
			addItems.mock.calls.map( ( [ item ] ) => [
				item.files,
				item.additionalData,
			] )
		).toEqual( [
			[ [ heic.native ], { post: 7 } ],
			[ [ heif.native ], { post: 7 } ],
		] );
	} );

	it( 'converts three photos at a time, even after one fails', async () => {
		const { wp, addItems, queue } = mockWp( { mediaFinalize: jest.fn() } );
		const uploader = mockUploader();
		convertHeicUploads( wp, uploader );
		uploader.add(
			[ '1.heic', '2.heic', '3.heic', '4.heic' ].map( pluploadFile )
		);
		uploader.add( [ pluploadFile( '5.heic' ) ] );
		const started = () =>
			addItems.mock.calls.map( ( [ { files } ] ) => files[ 0 ].name );

		expect( queue ).toHaveLength( 5 );
		expect( started() ).toEqual( [ '1.heic', '2.heic', '3.heic' ] );

		addItems.mock.calls[ 1 ][ 0 ].onError( new Error( 'No decoder.' ) );
		await nextTick();
		expect( started().slice( 3 ) ).toEqual( [ '4.heic' ] );

		addItems.mock.calls[ 0 ][ 0 ].onSuccess( [ { id: 1 } ] );
		await nextTick();
		expect( started().slice( 3 ) ).toEqual( [ '4.heic', '5.heic' ] );
	} );

	it( 'fills the placeholder once the photo is uploaded', async () => {
		const { wp, addItems, queue, Attachment } = mockWp( {
			mediaFinalize: jest.fn(),
		} );
		const uploader = mockUploader();
		convertHeicUploads( wp, uploader );
		uploader.add( [ pluploadFile( 'one.heic' ) ] );
		const [ attachment ] = queue;
		expect( attachment.get( 'uploading' ) ).toBe( true );

		await addItems.mock.calls[ 0 ][ 0 ].onSuccess( [ { id: 42 } ] );

		expect( Attachment.get ).toHaveBeenCalledWith( 42, attachment );
		expect( attachment.fetch ).toHaveBeenCalled();
		expect( attachment.get( 'uploading' ) ).toBe( false );
		expect( wp.Uploader.queue.reset ).toHaveBeenCalled();
	} );

	it( 'shows why a photo could not be converted', () => {
		const { wp, addItems, queue } = mockWp( { mediaFinalize: jest.fn() } );
		const uploader = mockUploader();
		convertHeicUploads( wp, uploader );
		const heic = pluploadFile( 'one.heic' );
		uploader.add( [ heic ] );

		addItems.mock.calls[ 0 ][ 0 ].onError( new Error( 'No decoder.' ) );

		expect( queue ).toEqual( [] );
		expect( wp.Uploader.errors ).toEqual( [
			{ message: 'No decoder.', data: {}, file: heic.native },
		] );
	} );

	it( 'does nothing when the server reads HEIC', () => {
		const { wp } = mockWp();
		const uploader = mockUploader( { serverReadsHeic: true } );
		convertHeicUploads( wp, uploader );

		expect( uploader.bind ).not.toHaveBeenCalled();
	} );

	it( 'sets up the upload queue only when nobody has', () => {
		const unset = mockWp();
		convertHeicUploads( unset.wp, mockUploader() );
		expect( unset.render.mock.calls[ 0 ][ 0 ].props ).toEqual( {
			settings: { mediaUpload: unset.wp.mediaUtils.uploadMedia },
			useSubRegistry: false,
		} );

		const editor = mockWp( { mediaFinalize: jest.fn() } );
		convertHeicUploads( editor.wp, mockUploader() );
		expect( editor.render ).not.toHaveBeenCalled();
	} );
} );
