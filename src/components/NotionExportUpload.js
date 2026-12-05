import { __, _n, sprintf } from '@wordpress/i18n';
import { useState } from '@wordpress/element';
import {
	Button,
	DropZone,
	FormFileUpload,
	Notice,
	ProgressBar,
	Spinner,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalHeading as Heading,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalHStack as HStack,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalText as Text,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalVStack as VStack,
} from '@wordpress/components';

import { Step } from './NotionConnect';
import NotionPicker from './NotionPicker';
import { uploadExport } from './notionExport';
import { previewImport } from './notionImportPreview';

/**
 * How to export from Notion, then a place to drop the file. Once the file
 * is up and unpacked, its pages and collections show in the same tree as
 * Notion's, to pick what to import, and to pick more from while the screen
 * stays open. The site deletes an export a day after it was last used.
 *
 * @param {Object}   props
 * @param {Object}   props.importJobs          Progress by item id.
 * @param {Function} props.onImportPages       Called with the export's id
 *                                             and a picked page.
 * @param {Function} props.onImportCollections Called with the export's id,
 *                                             the picked collection ids and
 *                                             their titles.
 */
export default function NotionExportUpload( {
	importJobs,
	onImportPages,
	onImportCollections,
} ) {
	// `{ phase: 'idle' | 'uploading' | 'unpacking' | 'ready' | 'error',
	// sent?, total?, upload?, error? }`
	const [ state, setState ] = useState( { phase: 'idle' } );

	const upload = ( files ) => {
		const file = files?.[ 0 ];
		if ( ! file ) {
			return;
		}
		setState( { phase: 'uploading', sent: 0, total: file.size } );
		uploadExport( file, setState )
			.then( ( result ) =>
				setState( { phase: 'ready', upload: result } )
			)
			.catch( ( err ) =>
				setState( {
					phase: 'error',
					error: err?.message ?? String( err ),
				} )
			);
	};
	const reset = () => setState( { phase: 'idle' } );

	if ( state.phase === 'uploading' ) {
		const percent = state.total
			? Math.round( ( state.sent / state.total ) * 100 )
			: 0;
		return (
			<VStack spacing={ 2 } alignment="left">
				<Text>
					{ sprintf(
						/* translators: %d: percentage of the file uploaded */
						__( 'Uploading… %d%%', 'cortext' ),
						percent
					) }
				</Text>
				<ProgressBar value={ percent } />
			</VStack>
		);
	}

	if ( state.phase === 'unpacking' ) {
		return (
			<HStack justify="flex-start" expanded={ false }>
				<Spinner />
				<Text variant="muted">
					{ __( 'Unpacking the export…', 'cortext' ) }
				</Text>
			</HStack>
		);
	}

	if ( state.phase === 'ready' ) {
		const { id, summary } = state.upload;
		return (
			<ExportPicker
				summary={ summary }
				importJobs={ importJobs }
				onImportPages={ ( item ) => onImportPages( id, item ) }
				onImportCollections={ ( ids, title ) =>
					onImportCollections( id, ids, title )
				}
				onPreview={ ( pick, retry ) =>
					previewImport( { ...pick, exportId: id }, retry )
				}
				onCancel={ reset }
			/>
		);
	}

	return (
		<VStack
			className="cortext-import-export"
			spacing={ 4 }
			alignment="left"
		>
			<VStack spacing={ 2 } alignment="left">
				<Heading level={ 2 }>
					{ __( 'Upload a Notion export', 'cortext' ) }
				</Heading>
				<Text variant="muted">
					{ __(
						'No integration needed. Export from Notion, then drop the file here.',
						'cortext'
					) }
				</Text>
			</VStack>
			<ol className="cortext-import-connect">
				<Step
					number={ 1 }
					title={ __( 'Export from Notion', 'cortext' ) }
				>
					<Text variant="muted">
						{ __(
							'Open the page you want to bring, then ••• → Export. For everything, use Settings → Export all workspace content.',
							'cortext'
						) }
					</Text>
				</Step>
				<Step number={ 2 } title={ __( 'Pick HTML', 'cortext' ) }>
					<Text variant="muted">
						{ __(
							'Choose HTML as the format and turn on Include subpages, so what’s inside comes along.',
							'cortext'
						) }
					</Text>
				</Step>
				<Step
					number={ 3 }
					title={ __( 'Upload the ZIP file', 'cortext' ) }
				>
					<Text variant="muted">
						{ __(
							'Drop it anywhere here or pick it. Big exports are fine.',
							'cortext'
						) }
					</Text>
					<FormFileUpload
						accept=".zip,application/zip"
						onChange={ ( event ) => upload( event.target.files ) }
						render={ ( { openFileDialog } ) => (
							<Button
								className="cortext-import-connect__link"
								variant="primary"
								onClick={ openFileDialog }
							>
								{ __( 'Choose a file', 'cortext' ) }
							</Button>
						) }
					/>
				</Step>
			</ol>
			{ state.phase === 'error' && (
				<Notice status="error" isDismissible={ false }>
					{ state.error }
				</Notice>
			) }
			<DropZone
				label={ __( 'Drop the Notion export to upload it', 'cortext' ) }
				onFilesDrop={ upload }
			/>
		</VStack>
	);
}

// The export's pages and collections in the same tree as Notion's, to pick
// what to bring.
function ExportPicker( {
	summary,
	importJobs,
	onImportPages,
	onImportCollections,
	onPreview,
	onCancel,
} ) {
	return (
		<VStack spacing={ 4 }>
			<VStack spacing={ 2 } alignment="left">
				<Heading level={ 2 }>
					{ __( 'What should we bring over?', 'cortext' ) }
				</Heading>
				<Text variant="muted">
					{ sprintf(
						/* translators: 1: pages, 2: collections, 3: documents in the collections, each with its count */
						__(
							'The export holds %1$s and %2$s with %3$s. Picking a page brings everything inside it.',
							'cortext'
						),
						sprintf(
							/* translators: %d: number of pages */
							_n(
								'%d page',
								'%d pages',
								summary.pages.length,
								'cortext'
							),
							summary.pages.length
						),
						sprintf(
							/* translators: %d: number of collections */
							_n(
								'%d collection',
								'%d collections',
								summary.collections.length,
								'cortext'
							),
							summary.collections.length
						),
						sprintf(
							/* translators: %d: number of documents in the collections */
							_n(
								'%d document',
								'%d documents',
								summary.rows,
								'cortext'
							),
							summary.rows
						)
					) }
				</Text>
			</VStack>
			<NotionPicker
				pages={ summary.pages }
				collections={ summary.collections }
				importJobs={ importJobs }
				onImportPages={ onImportPages }
				onImportCollections={ onImportCollections }
				onPreview={ onPreview }
			/>
			<div>
				<Button variant="tertiary" onClick={ onCancel }>
					{ __( 'Choose another file', 'cortext' ) }
				</Button>
			</div>
		</VStack>
	);
}
