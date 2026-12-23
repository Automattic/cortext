import { useCallback, useState } from '@wordpress/element';
import { __ } from '@wordpress/i18n';

import { uploadExport } from './notionExport';

/**
 * Uploads a Notion export for the Import screen. An export with one main
 * page starts importing it right away; any other waits for someone to pick.
 * So does a main page that was imported before, since importing it again
 * overwrites changes made here.
 *
 * @param {Function} onImportPage Called with the export's id and the page.
 * @return {Object} `{ state, upload, reset }`. `state` is `{ phase: 'idle' |
 *                  'uploading' | 'unpacking' | 'ready' | 'importing' |
 *                  'error', sent?, total?, upload?, title?, error? }`.
 */
export default function useExportUpload( onImportPage ) {
	const [ state, setState ] = useState( { phase: 'idle' } );

	const upload = useCallback(
		( file ) => {
			setState( { phase: 'uploading', sent: 0, total: file.size } );
			uploadExport( file, setState )
				.then( ( result ) => {
					const page = result.summary.pages.find(
						( { id } ) => id === result.summary.main_page
					);
					if ( ! page || page.document_id ) {
						setState( { phase: 'ready', upload: result } );
						return;
					}
					const title = page.title || __( '(untitled)', 'cortext' );
					onImportPage( result.id, {
						id: page.id,
						title,
						source: { page_id: page.id },
					} );
					setState( { phase: 'importing', title } );
				} )
				.catch( ( err ) =>
					setState( {
						phase: 'error',
						error: err?.message ?? String( err ),
					} )
				);
		},
		[ onImportPage ]
	);
	const reset = useCallback( () => setState( { phase: 'idle' } ), [] );

	return { state, upload, reset };
}
