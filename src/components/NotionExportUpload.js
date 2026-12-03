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
import { uploadExport } from './notionExport';

/**
 * How to export from Notion, then a place to drop the file. Once the file
 * is up and unpacked, it says what's in it and imports everything at once.
 *
 * @param {Object}   props
 * @param {Function} props.onImport Called with `{ id, summary }` to import
 *                                  everything in the export.
 */
export default function NotionExportUpload( { onImport } ) {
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
		return (
			<ExportSummary
				summary={ state.upload.summary }
				onImport={ () => {
					onImport( state.upload );
					reset();
				} }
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

function ExportSummary( { summary, onImport, onCancel } ) {
	const counts = [
		sprintf(
			/* translators: %d: number of pages */
			_n( '%d page', '%d pages', summary.pages, 'cortext' ),
			summary.pages
		),
		sprintf(
			/* translators: %d: number of collections */
			_n(
				'%d collection',
				'%d collections',
				summary.databases,
				'cortext'
			),
			summary.databases
		),
		sprintf(
			/* translators: %d: number of rows */
			_n( '%d row', '%d rows', summary.rows, 'cortext' ),
			summary.rows
		),
	];

	return (
		<VStack spacing={ 4 } alignment="left">
			<VStack spacing={ 2 } alignment="left">
				<Heading level={ 2 }>
					{ __( 'Ready to bring over', 'cortext' ) }
				</Heading>
				<Text variant="muted">
					{ sprintf(
						/* translators: 1: pages, 2: collections, 3: rows, each with its count */
						__(
							'This export holds %1$s, %2$s and %3$s.',
							'cortext'
						),
						...counts
					) }
				</Text>
			</VStack>
			<ul className="cortext-import-export__roots">
				{ summary.roots.map( ( root ) => (
					<li key={ root.id }>{ root.title }</li>
				) ) }
			</ul>
			<HStack justify="flex-start">
				<Button variant="primary" onClick={ onImport }>
					{ __( 'Import everything', 'cortext' ) }
				</Button>
				<Button variant="tertiary" onClick={ onCancel }>
					{ __( 'Choose another file', 'cortext' ) }
				</Button>
			</HStack>
		</VStack>
	);
}
