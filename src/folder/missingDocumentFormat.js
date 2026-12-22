import apiFetch from '@wordpress/api-fetch';
import { speak } from '@wordpress/a11y';
import {
	RichTextShortcut,
	store as blockEditorStore,
	useBlockEditContext,
} from '@wordpress/block-editor';
import { Button, Popover } from '@wordpress/components';
import { useRegistry, useSelect } from '@wordpress/data';
import { store as editorStore } from '@wordpress/editor';
import { useEffect, useState } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';
import { displayShortcut, shortcutAriaLabel } from '@wordpress/keycodes';
import { registerFormatType } from '@wordpress/rich-text';

import { notifySidebarTreeChanged } from '../hooks/sidebarTreeInvalidation';
import missingDocumentsStore from './missingDocumentsStore';
import { comparableTarget, findWikiLinks, linkBlocks } from './wikiLinks';

const FORMAT = 'cortext/missing-document';
const CLASS_NAME = 'cortext-missing-document';

/**
 * The links in a piece of text that find no document.
 *
 * @param {string}   text    Text.
 * @param {Array}    formats Rich text formats.
 * @param {string[]} missing Comparable targets that find no document.
 * @return {Object[]} Links, from `findWikiLinks`.
 */
export function findMissingLinks( text, formats, missing ) {
	return missing.length
		? findWikiLinks( text, formats ).filter( ( { target } ) =>
				missing.includes( comparableTarget( target ) )
		  )
		: [];
}

/**
 * Makes the document a link names, and turns every link to it in the open
 * document into a mention.
 *
 * @param {Object} registry   Data registry of the editor.
 * @param {number} documentId Document the link is in.
 * @param {string} target     Link target.
 * @return {Promise<Object>} The document: `id`, `title`, `link`, `path`.
 */
export async function createLinkedDocument( registry, documentId, target ) {
	const linked = await apiFetch( {
		path: `/cortext/v1/folder/links/${ documentId }`,
		method: 'POST',
		data: { target },
	} );
	const { getBlocks } = registry.select( blockEditorStore );
	const { updateBlockAttributes } = registry.dispatch( blockEditorStore );
	registry.batch( () => {
		linkBlocks( getBlocks(), target, linked ).forEach(
			( attributes, clientId ) =>
				updateBlockAttributes( clientId, attributes )
		);
	} );
	notifySidebarTreeChanged();
	return linked;
}

function linkFolder( target ) {
	return target.includes( '/' )
		? target.slice( 0, target.lastIndexOf( '/' ) )
		: '';
}

function Offer( { documentId, link, anchor } ) {
	const registry = useRegistry();
	const [ isBusy, setIsBusy ] = useState( false );
	const [ error, setError ] = useState( null );
	const { target } = link;
	const folder = linkFolder( target );
	const name = folder ? target.slice( folder.length + 1 ) : target;

	useEffect( () => {
		speak(
			sprintf(
				/* translators: 1: document name. 2: keyboard shortcut. */
				__(
					'No document called “%1$s” yet. Press %2$s to create it.',
					'cortext'
				),
				name,
				shortcutAriaLabel.primary( 'enter' )
			)
		);
	}, [ name ] );

	const create = async () => {
		if ( isBusy ) {
			return;
		}
		setIsBusy( true );
		setError( null );
		try {
			await createLinkedDocument( registry, documentId, target );
			speak(
				sprintf(
					/* translators: %s: document name. */
					__( 'Created “%s” and linked it.', 'cortext' ),
					name
				)
			);
		} catch ( err ) {
			const message =
				err?.message ??
				__( 'Couldn’t create the document. Try again.', 'cortext' );
			setError( message );
			speak( message, 'assertive' );
			setIsBusy( false );
		}
	};

	return (
		<>
			<RichTextShortcut
				type="primary"
				character="enter"
				onUse={ create }
			/>
			<Popover
				anchor={ anchor }
				placement="bottom-start"
				offset={ 6 }
				shift
				focusOnMount={ false }
				className="cortext-missing-document-offer"
				role="group"
				aria-label={ __( 'Missing document', 'cortext' ) }
			>
				<p className="cortext-missing-document-offer__text">
					{ error ??
						sprintf(
							/* translators: %s: document name. */
							__( 'No document called “%s” yet.', 'cortext' ),
							name
						) }
					{ ! error && folder && (
						<span className="cortext-missing-document-offer__folder">
							{ sprintf(
								/* translators: %s: folder path. */
								__( 'It goes in %s.', 'cortext' ),
								folder
							) }
						</span>
					) }
				</p>
				<Button
					variant="primary"
					size="compact"
					isBusy={ isBusy }
					disabled={ isBusy }
					accessibleWhenDisabled
					onClick={ create }
					shortcut={ displayShortcut.primary( 'enter' ) }
				>
					{ __( 'Create document', 'cortext' ) }
				</Button>
			</Popover>
		</>
	);
}

function MissingDocumentEdit( { value, contentRef } ) {
	const { clientId } = useBlockEditContext();
	const { documentId, missing } = useSelect( ( select ) => {
		const id = select( editorStore ).getCurrentPostId();
		return {
			documentId: id,
			missing: select( missingDocumentsStore ).getMissing( id ),
		};
	}, [] );
	const links = findMissingLinks( value.text, value.formats, missing );
	const index = links.findIndex(
		( { start, end } ) => value.start >= start && value.end <= end
	);
	// The caret arrives before the link is painted the first time.
	const [ anchor, setAnchor ] = useState( null );
	useEffect( () => {
		setAnchor(
			index < 0
				? null
				: contentRef.current?.querySelector(
						`.${ CLASS_NAME }[data-link="${ index }"]`
				  ) ?? null
		);
	}, [ index, contentRef, value.text ] );

	if ( index < 0 || ! anchor ) {
		return null;
	}
	return (
		<Offer
			key={ `${ clientId }-${ links[ index ].target }` }
			documentId={ documentId }
			link={ links[ index ] }
			anchor={ anchor }
		/>
	);
}

// Only paints: the text stays `[[Target]]` in the document and in its file,
// so published pages, exports and people who can't create documents see
// plain text.
registerFormatType( FORMAT, {
	title: __( 'Missing document', 'cortext' ),
	tagName: 'span',
	className: CLASS_NAME,
	attributes: { role: 'role', label: 'aria-label', index: 'data-link' },
	edit: MissingDocumentEdit,
	__experimentalGetPropsForEditableTreePreparation: ( select ) => ( {
		missing: select( missingDocumentsStore ).getMissing(
			select( editorStore ).getCurrentPostId()
		),
	} ),
	__experimentalCreatePrepareEditableTree:
		( { missing } ) =>
		( formats, text ) => {
			const links = findMissingLinks( text, formats, missing ?? [] );
			if ( ! links.length ) {
				return formats;
			}
			const next = formats.slice();
			links.forEach( ( { start, end, label }, index ) => {
				const format = {
					type: FORMAT,
					attributes: {
						role: 'link',
						label: sprintf(
							/* translators: %s: link text. */
							__( '%s, no document yet', 'cortext' ),
							label
						),
						index: String( index ),
					},
				};
				for ( let i = start; i < end; i++ ) {
					next[ i ] = [ ...( next[ i ] ?? [] ), format ];
				}
			} );
			return next;
		},
} );
