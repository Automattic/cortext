import { __, _n, sprintf } from '@wordpress/i18n';
import { useEffect, useState } from '@wordpress/element';
import {
	Button,
	Modal,
	Notice,
	Spinner,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalHStack as HStack,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalText as Text,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalVStack as VStack,
} from '@wordpress/components';

import ReasonGroup from './ImportReasonGroup';
import { previewCauseLines, previewReasonLabel } from './notionImportPreview';
import { listIconForRecord } from '../documents';

/**
 * What importing the picked collections would leave out of their
 * properties, checked before anything is written, with a button to import
 * them anyway.
 *
 * @param {Object}   props
 * @param {Function} props.check       `( retry )`: asks for the preview,
 *                                     resolving to `{ collections,
 *                                     skipped }`; `retry` carries a
 *                                     `signal` and an `onWait`.
 * @param {string}   props.importLabel Label of the import button.
 * @param {Function} props.onImport    Imports the pick.
 * @param {Function} props.onClose     Closes the preview.
 */
export default function ImportPreview( {
	check,
	importLabel,
	onImport,
	onClose,
} ) {
	const [ state, setState ] = useState( { status: 'checking' } );
	const [ wait, setWait ] = useState( 0 );

	useEffect( () => {
		// Closing stops trying again, so an abandoned check doesn't keep
		// asking Notion while an import runs.
		const controller = new AbortController();
		const cancelled = () => controller.signal.aborted;
		check( { signal: controller.signal, onWait: setWait } )
			.then( ( result ) => {
				if ( ! cancelled() ) {
					setState( { status: 'done', result } );
				}
			} )
			.catch( ( error ) => {
				if ( ! cancelled() ) {
					setState( {
						status: 'error',
						message:
							error?.message ||
							__( 'Couldn’t check the import.', 'cortext' ),
					} );
				}
			} );
		return () => controller.abort();
		// Checks once per opening.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [] );

	const blocked =
		state.result?.collections.filter( ( { blocked: why } ) => why ) ?? [];

	return (
		<Modal
			className="cortext-import-preview"
			title={ __( 'Before you import', 'cortext' ) }
			onRequestClose={ onClose }
			size="medium"
		>
			<VStack spacing={ 6 }>
				{ state.status === 'checking' && (
					<HStack justify="flex-start" expanded={ false }>
						<Spinner />
						<Text variant="muted">
							{ wait > 0
								? sprintf(
										/* translators: %d: seconds until the check is tried again */
										_n(
											'Notion asked us to slow down. Trying again in %d second…',
											'Notion asked us to slow down. Trying again in %d seconds…',
											wait,
											'cortext'
										),
										wait
								  )
								: __(
										'Checking what will be imported…',
										'cortext'
								  ) }
						</Text>
					</HStack>
				) }
				{ state.status === 'error' && (
					<Notice status="error" isDismissible={ false }>
						{ state.message }
					</Notice>
				) }
				{ blocked.map( ( collection ) => (
					<Notice
						key={ collection.data_source_id }
						status="warning"
						isDismissible={ false }
					>
						{ collection.blocked }
					</Notice>
				) ) }
				{ state.status === 'done' && (
					<PreviewResult
						skipped={ state.result.skipped }
						updating={ state.result.collections.some(
							( collection ) => collection.updating
						) }
					/>
				) }
				<HStack justify="flex-end">
					<Button
						__next40pxDefaultSize
						variant="tertiary"
						onClick={ onClose }
					>
						{ __( 'Cancel', 'cortext' ) }
					</Button>
					<Button
						__next40pxDefaultSize
						variant="primary"
						disabled={
							state.status === 'checking' || blocked.length > 0
						}
						accessibleWhenDisabled
						onClick={ () => {
							onImport();
							onClose();
						} }
					>
						{ importLabel }
					</Button>
				</HStack>
			</VStack>
		</Modal>
	);
}

function PreviewResult( { skipped, updating } ) {
	return (
		<VStack spacing={ 4 }>
			{ skipped.length ? (
				<div className="cortext-import-history">
					{ skipped.map( ( group ) => (
						<ReasonGroup
							key={ group.reason }
							group={ group }
							label={ previewReasonLabel }
							causes={ previewCauseLines }
							renderDocument={ ( collection ) => (
								<CollectionName collection={ collection } />
							) }
						/>
					) ) }
				</div>
			) : (
				// An update leaves what an earlier import left out as it is.
				<Text>
					{ updating
						? __(
								'Nothing new is left out of these properties.',
								'cortext'
						  )
						: __( 'Every property will be imported.', 'cortext' ) }
				</Text>
			) }
			<Text variant="muted">
				{ __(
					'This checks the properties of the collections you picked. Pages and what’s in them, files and links are checked as they import, and Imports lists anything that wasn’t imported.',
					'cortext'
				) }
			</Text>
		</VStack>
	);
}

function CollectionName( { collection } ) {
	return (
		<span className="cortext-import-preview__name">
			<span className="cortext-import-history__icon" aria-hidden="true">
				{ listIconForRecord(
					{ cortext_defines_trait: true, cortext_in_tree: true },
					16
				) }
			</span>
			{ collection.title || __( '(untitled)', 'cortext' ) }
		</span>
	);
}
