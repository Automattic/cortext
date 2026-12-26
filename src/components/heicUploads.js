const HEIC_EXTENSION = /\.hei[cf]$/i;
// The queue would decode every photo at once, and a large one can take
// 100 MB of memory or more while it's open.
const MAX_CONCURRENT_PHOTOS = 3;

// Where WordPress has browser-side image processing on, the open editor sets up
// the upload queue. It's off on plain HTTP sites, and there nobody has.
function ensureQueueSettings( wp ) {
	const { store, MediaUploadProvider } = wp.uploadMedia;
	const { uploadMedia } = wp.mediaUtils;
	const { mediaUpload, mediaFinalize } = wp.data
		.select( store )
		.getSettings();
	if ( mediaFinalize || mediaUpload === uploadMedia ) {
		return;
	}
	const { createElement, createRoot } = wp.element;
	createRoot( document.createElement( 'div' ) ).render(
		createElement( MediaUploadProvider, {
			settings: { mediaUpload: uploadMedia },
			useSubRegistry: false,
		} )
	);
}

function resetFinishedQueue( wp ) {
	const { queue } = wp.Uploader;
	if ( queue.all( ( attachment ) => ! attachment.get( 'uploading' ) ) ) {
		queue.reset();
	}
}

// Shows a file in the media window the way the window shows its own uploads.
// Returns a function that uploads it through the queue and resolves when it's
// done, whether it worked or not.
function uploadHeic( wp, file, postId ) {
	const { Attachment } = wp.media.model;
	const attachment = Attachment.create( {
		file,
		uploading: true,
		date: new Date(),
		filename: file.name,
		menuOrder: 0,
		uploadedTo: postId,
		loaded: 0,
		size: file.size,
		percent: 0,
		type: 'image',
	} );
	wp.Uploader.queue.add( attachment );

	return () =>
		new Promise( ( resolve ) => {
			wp.data.dispatch( wp.uploadMedia.store ).addItems( {
				files: [ file ],
				additionalData: postId ? { post: postId } : {},
				async onSuccess( [ { id } ] ) {
					resolve();
					attachment.set( { id } );
					Attachment.get( id, attachment );
					[ 'file', 'loaded', 'size', 'percent' ].forEach( ( key ) =>
						attachment.unset( key, { silent: true } )
					);
					attachment.set( { uploading: false }, { silent: true } );
					try {
						await attachment.fetch();
					} finally {
						resetFinishedQueue( wp );
					}
				},
				onError( error ) {
					resolve();
					attachment.destroy();
					wp.Uploader.errors.unshift( {
						message: error?.message ?? error,
						data: {},
						file,
					} );
					resetFinishedQueue( wp );
				},
			} );
		} );
}

// Converts the HEIC photos added to a media window to JPEG, with the same queue
// the image block uses. Core does this in its own screens, but only on pages
// isolated from other origins, and then it takes over every image. Here the
// other files stay in the batch and upload as usual. A server that can read
// HEIC converts it by itself.
export function convertHeicUploads( wp, uploader ) {
	if ( ! uploader?.settings.heic_upload_error ) {
		return;
	}
	ensureQueueSettings( wp );

	const waiting = [];
	let active = 0;
	function startNext() {
		if ( active >= MAX_CONCURRENT_PHOTOS || ! waiting.length ) {
			return;
		}
		active++;
		waiting
			.shift()()
			.then( () => {
				active--;
				startNext();
			} );
	}

	uploader.bind(
		'FilesAdded',
		( up, files ) => {
			const postId = Number( up.settings.multipart_params.post_id ) || 0;
			const photos = files.filter( ( { name } ) =>
				HEIC_EXTENSION.test( name )
			);
			photos.forEach( ( file ) => {
				// Removing it from the window's uploader discards its contents.
				const photo = file.getNative();
				files.splice( files.indexOf( file ), 1 );
				up.removeFile( file );
				waiting.push( uploadHeic( wp, photo, postId ) );
				startNext();
			} );
		},
		null,
		// Ahead of the window's own handler, which uploads what is left.
		100
	);
}
