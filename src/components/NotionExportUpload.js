import { __, _n, sprintf } from '@wordpress/i18n';
import {
	Button,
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
import { previewImport } from './notionImportPreview';

/**
 * An uploaded Notion export: how to get one, its progress, and what to pick
 * from it. An export with one main page is imported without picking (see
 * `useExportUpload`). The rest show their pages and collections in the same
 * tree as Notion's, to pick what to import, and to pick more from while the
 * screen stays open. The site deletes an export a day after it was last
 * used.
 *
 * @param {Object}   props
 * @param {Object}   props.state               `useExportUpload`'s state.
 * @param {Function} props.onFile              Called with the files chosen.
 * @param {Function} props.onReset             Goes back to choosing a file.
 * @param {Object}   props.importJobs          Progress by item id.
 * @param {Function} props.onImportPages       Called with the export's id
 *                                             and a picked page.
 * @param {Function} props.onImportCollections Called with the export's id,
 *                                             the picked collection ids and
 *                                             their titles.
 */
export default function NotionExportUpload( {
	state,
	onFile,
	onReset,
	importJobs,
	onImportPages,
	onImportCollections,
} ) {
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
				onCancel={ onReset }
			/>
		);
	}

	if ( state.phase === 'importing' ) {
		return (
			<VStack spacing={ 3 } alignment="left">
				<Text variant="muted">
					{ sprintf(
						/* translators: %s: title of the page that holds everything in the export */
						__(
							'“%s” holds everything in the file, so there was nothing to pick.',
							'cortext'
						),
						state.title
					) }
				</Text>
				<Button variant="secondary" onClick={ onReset }>
					{ __( 'Choose another file', 'cortext' ) }
				</Button>
			</VStack>
		);
	}

	return (
		<VStack spacing={ 4 } alignment="left">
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
							'Open the page you want to import, then ••• → Export. For everything, use Settings → Export all workspace content.',
							'cortext'
						) }
					</Text>
				</Step>
				<Step number={ 2 } title={ __( 'Pick HTML', 'cortext' ) }>
					<Text variant="muted">
						{ __(
							'Choose HTML as the format and turn on Include subpages, so what’s inside is imported too.',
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
							'Drop it anywhere on this screen or choose it. Big exports are fine.',
							'cortext'
						) }
					</Text>
					<ChooseExportFile
						className="cortext-import-connect__link"
						onFile={ onFile }
					/>
				</Step>
			</ol>
			{ state.phase === 'error' && (
				<Notice status="error" isDismissible={ false }>
					{ state.error }
				</Notice>
			) }
		</VStack>
	);
}

/**
 * The button that opens the file dialog for a Notion export.
 *
 * @param {Object}   props
 * @param {string=}  props.className Class of the button.
 * @param {Function} props.onFile    Called with the files chosen.
 */
export function ChooseExportFile( { className, onFile } ) {
	return (
		<FormFileUpload
			accept=".zip,application/zip"
			onChange={ ( event ) => onFile( event.target.files ) }
			render={ ( { openFileDialog } ) => (
				<Button
					className={ className }
					variant="primary"
					onClick={ openFileDialog }
				>
					{ __( 'Choose a file', 'cortext' ) }
				</Button>
			) }
		/>
	);
}

// The export's pages and collections in the same tree as Notion's, to pick
// what to import.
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
					{ __( 'What should we import?', 'cortext' ) }
				</Heading>
				<Text variant="muted">
					{ sprintf(
						/* translators: 1: pages, 2: collections, 3: documents in the collections, each with its count */
						__(
							'The export holds %1$s and %2$s with %3$s. Picking a page imports everything inside it.',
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
