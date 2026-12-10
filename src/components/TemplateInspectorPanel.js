import {
	Button,
	Notice,
	PanelBody,
	ToggleControl,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalHStack as HStack,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalConfirmDialog as ConfirmDialog,
} from '@wordpress/components';
import { store as coreStore, useEntityRecord } from '@wordpress/core-data';
import { useDispatch } from '@wordpress/data';
import { useEffect, useState } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';

import { useActiveEditor } from './ActiveEditorContext';
import {
	TEMPLATE_META_KIND,
	TEMPLATE_POST_TYPE,
	deleteTemplate,
	duplicateTemplate,
	setTemplateDefault,
	templateCollectionId,
	useOpenTemplate,
	useOpenTemplatesList,
	useTemplates,
} from '../templates';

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
	const { flushActiveEditor } = useActiveEditor();
	const { clearEntityRecordEdits } = useDispatch( coreStore );
	const openTemplate = useOpenTemplate();
	const openTemplatesList = useOpenTemplatesList();
	const [ isDefault, setIsDefault ] = useState( false );
	const [ isBusy, setIsBusy ] = useState( false );
	const [ isConfirmingDelete, setIsConfirmingDelete ] = useState( false );
	const [ error, setError ] = useState( null );

	// A change made here shows right away, before the list reloads.
	const savedIsDefault = Boolean(
		listedIsDefault ?? template?.cortext_is_default
	);
	useEffect( () => setIsDefault( savedIsDefault ), [ savedIsDefault ] );

	const toggleDefault = async ( next ) => {
		setError( null );
		setIsBusy( true );
		try {
			await setTemplateDefault( templateId, next );
			setIsDefault( next );
		} catch {
			setError(
				__( "Couldn't change the default template.", 'cortext' )
			);
		} finally {
			setIsBusy( false );
		}
	};

	// Saves first, so the copy has what's on screen, then opens the copy.
	const duplicate = async () => {
		setError( null );
		setIsBusy( true );
		try {
			if ( ( await flushActiveEditor() ) === false ) {
				throw new Error();
			}
			const copied = await duplicateTemplate( templateId );
			if ( copied?.id ) {
				openTemplate( copied.id );
			}
		} catch {
			setError( __( "Couldn't duplicate the template.", 'cortext' ) );
		} finally {
			setIsBusy( false );
		}
	};

	const remove = async () => {
		setIsConfirmingDelete( false );
		setError( null );
		setIsBusy( true );
		try {
			await deleteTemplate( templateId );
		} catch {
			setError( __( "Couldn't delete the template.", 'cortext' ) );
			setIsBusy( false );
			return;
		}
		// Nothing left to save once the template is gone.
		clearEntityRecordEdits( 'postType', TEMPLATE_POST_TYPE, templateId );
		openTemplatesList( collection ?? collectionId );
	};

	const collectionTitle =
		collection?.title?.raw || __( 'this collection', 'cortext' );

	return (
		<PanelBody title={ __( 'Template', 'cortext' ) }>
			{ error ? (
				<Notice status="error" onRemove={ () => setError( null ) }>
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
				<ConfirmDialog
					size="small"
					onConfirm={ remove }
					onCancel={ () => setIsConfirmingDelete( false ) }
					confirmButtonText={ __( 'Delete', 'cortext' ) }
				>
					{ sprintf(
						/* translators: %s: template title */
						__(
							'Delete “%s”? It disappears from every New menu, and documents created from it keep their content. This can’t be undone.',
							'cortext'
						),
						template?.title?.raw ||
							__( 'Untitled template', 'cortext' )
					) }
				</ConfirmDialog>
			) : null }
		</PanelBody>
	);
}
