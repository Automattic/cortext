import {
	Button,
	Notice,
	PanelBody,
	ToggleControl,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalHStack as HStack,
} from '@wordpress/components';
import { useEntityRecord } from '@wordpress/core-data';
import { useCallback, useEffect, useState } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';

import TemplateDeleteDialog from './TemplateDeleteDialog';
import {
	TEMPLATE_META_KIND,
	TEMPLATE_POST_TYPE,
	setTemplateDefault,
	templateCollectionId,
	useOpenTemplate,
	useOpenTemplatesList,
	useTemplates,
} from '../templates';
import useTemplateActions from '../templates/useTemplateActions';
import { titleText } from '../documents/title';

/**
 * The template's own settings in the sidebar: whether New starts from it,
 * and ways to copy or delete it.
 *
 * @param {Object}  props
 * @param {number}  props.templateId Template ID.
 * @param {boolean} props.isLocked   Whether the editor is read-only.
 */
export default function TemplateInspectorPanel( { templateId, isLocked } ) {
	const { record: template } = useEntityRecord(
		'postType',
		TEMPLATE_POST_TYPE,
		templateId
	);
	const collectionId = templateCollectionId( template );
	// The default moves between templates on the server, and the lists are
	// what reload when it does, so the flag comes from the template's list.
	const { templates } = useTemplates( {
		kind: template?.meta?.[ TEMPLATE_META_KIND ],
		collectionId,
		enabled: Boolean( template ),
	} );
	const listedIsDefault = templates.find(
		( listed ) => listed.id === templateId
	)?.is_default;
	const { record: collection } = useEntityRecord(
		'postType',
		'crtxt_document',
		collectionId ?? 0,
		{ enabled: Boolean( collectionId ) }
	);
	const openTemplate = useOpenTemplate();
	const openTemplatesList = useOpenTemplatesList();
	const { run, duplicate, remove, isBusy, error, dismissError } =
		useTemplateActions( templateId, {
			onDuplicated: useCallback(
				( copied ) => openTemplate( copied.id ),
				[ openTemplate ]
			),
			onDeleted: useCallback(
				() => openTemplatesList( collection ?? collectionId ),
				[ collection, collectionId, openTemplatesList ]
			),
		} );
	const [ isDefault, setIsDefault ] = useState( false );
	const [ isConfirmingDelete, setIsConfirmingDelete ] = useState( false );

	// A change made here shows right away, before the list reloads.
	const savedIsDefault = Boolean(
		listedIsDefault ?? template?.cortext_is_default
	);
	useEffect( () => setIsDefault( savedIsDefault ), [ savedIsDefault ] );

	const toggleDefault = ( next ) =>
		run(
			async () => {
				await setTemplateDefault( templateId, next );
				setIsDefault( next );
			},
			__( "Couldn't change the default template.", 'cortext' )
		);

	const collectionTitle =
		titleText( collection?.title ) || __( 'this collection', 'cortext' );

	return (
		<PanelBody title={ __( 'Template', 'cortext' ) }>
			{ error ? (
				<Notice status="error" onRemove={ dismissError }>
					{ error }
				</Notice>
			) : null }
			<ToggleControl
				__nextHasNoMarginBottom
				label={
					collectionId
						? sprintf(
								/* translators: %s: collection title. */
								__( 'Use for new documents in %s', 'cortext' ),
								collectionTitle
						  )
						: __( 'Use for new documents', 'cortext' )
				}
				help={ __(
					'New starts every document from this template.',
					'cortext'
				) }
				checked={ isDefault }
				onChange={ toggleDefault }
				disabled={ isBusy || isLocked || ! template }
			/>
			<HStack
				className="cortext-template-inspector__actions"
				justify="flex-start"
			>
				<Button
					variant="secondary"
					onClick={ duplicate }
					disabled={ isBusy || ! template }
					size="compact"
				>
					{ __( 'Duplicate', 'cortext' ) }
				</Button>
				<Button
					variant="secondary"
					isDestructive
					onClick={ () => setIsConfirmingDelete( true ) }
					disabled={ isBusy || isLocked || ! template }
					size="compact"
				>
					{ __( 'Delete', 'cortext' ) }
				</Button>
			</HStack>
			{ isConfirmingDelete ? (
				<TemplateDeleteDialog
					title={ titleText( template?.title ) }
					onConfirm={ () => {
						setIsConfirmingDelete( false );
						remove();
					} }
					onCancel={ () => setIsConfirmingDelete( false ) }
				/>
			) : null }
		</PanelBody>
	);
}
