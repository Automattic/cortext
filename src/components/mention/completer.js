import { store as coreStore } from '@wordpress/core-data';
import { useSelect } from '@wordpress/data';
import { store as editorStore } from '@wordpress/editor';
import { useEffect, useMemo, useState } from '@wordpress/element';
import { VisuallyHidden } from '@wordpress/components';
import { addFilter } from '@wordpress/hooks';
import { __, sprintf } from '@wordpress/i18n';

import { DOCUMENT_POST_TYPE } from '../../collections';
import { COLLECTION_ICON } from '../../documents/icons';
import { propertyKey, SYSTEM_PROPERTY_KEYS } from '../../utils/propertyText';
import DocumentIcon from '../DocumentIcon';
import { FieldTypeIcon, SystemFieldIcon } from '../fields/fieldTypes';
import { selectRowPropertyFields } from '../../utils/rowPropertyFields';
import { fetchCortextLinkSuggestions } from '../fetchCortextLinkSuggestions';
import {
	PROPERTY_ATTRIBUTE,
	PROPERTY_CLASS,
	PROPERTY_EMPTY_ATTRIBUTE,
} from './constants';
import { propertySnapshot } from './propertySnapshot';

export const MENTION_COMPLETER_NAME = 'cortext/mention';

const SEARCH_DELAY_MS = 250;
// A bare `@` shows a few properties and leaves room for documents; a search
// shows more.
const BARE_PROPERTY_LIMIT = 3;
const PROPERTY_LIMIT = 5;
const ICON_SIZE = 18;
const NO_ITEMS = [];

function foldText( text ) {
	return String( text )
		.normalize( 'NFD' )
		.replace( /[\u0300-\u036f]/g, '' )
		.toLowerCase();
}

// Like the default autocomplete filter: the search matches the start of any
// word in the label, ignoring case and accents. Document search on the server
// also matches content, so documents go through this filter too.
export function matchesWordStart( label, search ) {
	if ( ! search ) {
		return true;
	}
	const needle = foldText( search ).replace( /[.*+?^${}()|[\]\\]/g, '\\$&' );
	return new RegExp( `(?:\\b|\\s|^)${ needle }` ).test( foldText( label ) );
}

// One line per option: icon, name, and on the right the property's value or
// where the document lives, faded and cut short when it doesn't fit. The first
// option of each group carries the group's heading above it.
function MentionOptionLabel( { icon, label, value, kind, group, isDivided } ) {
	return (
		<span className="cortext-mention-option">
			{ group ? (
				<span
					className={ `cortext-mention-option__group${
						isDivided ? ' is-divided' : ''
					}` }
					aria-hidden="true"
				>
					{ group }
				</span>
			) : null }
			<VisuallyHidden>{ kind }</VisuallyHidden>
			{ icon }
			<span className="cortext-mention-option__label">{ label }</span>
			{ value ? (
				<span className="cortext-mention-option__value">{ value }</span>
			) : null }
		</span>
	);
}

// A property whose name another collection of the row also uses gets its
// collection: "Status (<icon>Tasks)".
function propertyName( field ) {
	const trait = field.propertyTrait;
	if ( ! trait ) {
		return field.label;
	}
	return (
		<>
			{ field.label } (
			<span className="cortext-mention-option__trait">
				<DocumentIcon
					icon={ trait.icon || COLLECTION_ICON }
					size={ ICON_SIZE - 4 }
				/>
				{ trait.title }
			</span>
			)
		</>
	);
}

function propertyIcon( field ) {
	return SYSTEM_PROPERTY_KEYS.includes( field.id ) ? (
		<SystemFieldIcon fieldId={ field.id } />
	) : (
		<FieldTypeIcon type={ field.cortextFieldType } />
	);
}

// The open document's properties matching the search, when it's a row.
function usePropertyItems( search ) {
	const { fields, record } = useSelect( ( select ) => {
		const { getCurrentPostId, getCurrentPostType } = select( editorStore );
		const postId = getCurrentPostId();
		if ( ! postId ) {
			return { fields: NO_ITEMS, record: null };
		}
		return {
			fields: selectRowPropertyFields( select, postId ) ?? NO_ITEMS,
			record: select( coreStore ).getEditedEntityRecord(
				'postType',
				getCurrentPostType(),
				postId
			),
		};
	}, [] );

	return useMemo(
		() =>
			fields
				.filter( ( field ) => matchesWordStart( field.label, search ) )
				.slice( 0, search ? PROPERTY_LIMIT : BARE_PROPERTY_LIMIT )
				.map( ( field ) => {
					const key = propertyKey( field );
					const snapshot = propertySnapshot( field, record );
					return {
						key: `property-${ key }`,
						value: { kind: 'property', key, ...snapshot },
						labelProps: {
							icon: propertyIcon( field ),
							label: propertyName( field ),
							// The value the way it'll look in the text: chips,
							// the check, a link.
							value: snapshot.empty ? (
								__( 'Empty', 'cortext' )
							) : (
								<span
									className={ PROPERTY_CLASS }
									// Markup built by `propertyMarkup`, which escapes values.
									dangerouslySetInnerHTML={ {
										__html: snapshot.html,
									} }
								/>
							),
							kind: __( 'Property:', 'cortext' ),
						},
					};
				} ),
		[ fields, record, search ]
	);
}

function useDocumentItems( search ) {
	const [ items, setItems ] = useState( NO_ITEMS );

	useEffect( () => {
		let isCanceled = false;
		const timer = setTimeout( async () => {
			const options = await fetchMentionOptions( search );
			if ( ! isCanceled ) {
				setItems( options );
			}
		}, SEARCH_DELAY_MS );
		return () => {
			isCanceled = true;
			clearTimeout( timer );
		};
	}, [ search ] );

	// Where each document lives: its collection when it's a row, else its
	// parent page. Read from core-data, which the sidebar and breadcrumbs
	// already fill for most documents.
	const places = useSelect(
		( select ) => {
			const { getEntityRecord } = select( coreStore );
			const titleOf = ( id ) => {
				const record = id
					? getEntityRecord( 'postType', DOCUMENT_POST_TYPE, id )
					: null;
				return record?.title?.raw || record?.title?.rendered || '';
			};
			return items.map( ( option ) =>
				titleOf( option.collectionId || option.parent )
			);
		},
		[ items ]
	);

	// Filter with what's typed now, not with the search the results came
	// from: until the next search lands, older results that no longer match
	// must not stay pickable.
	return useMemo(
		() =>
			items
				.map( ( option, index ) => ( {
					...option,
					labelProps: {
						icon: (
							<DocumentIcon
								icon={
									option.icon ||
									( option.cortext_defines_trait
										? COLLECTION_ICON
										: '' )
								}
								size={ ICON_SIZE }
							/>
						),
						label: option.label,
						value: places[ index ]
							? sprintf(
									/* translators: %s: title of the page or collection a document is in. */
									__( 'in %s', 'cortext' ),
									places[ index ]
							  )
							: '',
						kind: __( 'Document:', 'cortext' ),
					},
				} ) )
				.filter( ( option ) =>
					matchesWordStart( option.label, search )
				),
		[ items, places, search ]
	);
}

// A row's own properties come first, then documents to mention, each group
// under its own heading.
export function useMentionItems( filterValue ) {
	const properties = usePropertyItems( filterValue );
	const documents = useDocumentItems( filterValue );
	return [
		useMemo( () => {
			const withLabel = ( item, group, isDivided ) => {
				const { labelProps, ...rest } = item;
				return {
					...rest,
					label: (
						<MentionOptionLabel
							{ ...labelProps }
							group={ group }
							isDivided={ isDivided }
						/>
					),
				};
			};
			return [
				...properties.map( ( item, index ) =>
					withLabel(
						item,
						index === 0 ? __( 'Properties', 'cortext' ) : null,
						false
					)
				),
				...documents.map( ( item, index ) =>
					withLabel(
						item,
						index === 0 && properties.length > 0
							? __( 'Documents', 'cortext' )
							: null,
						true
					)
				),
			];
		}, [ properties, documents ] ),
	];
}

export async function fetchMentionOptions( search ) {
	const documents = await fetchCortextLinkSuggestions( search, {
		perPage: 10,
	} );

	return documents.map( ( document ) => {
		const option = {
			...document,
			kind: 'document',
		};
		return {
			...option,
			key: `document-${ document.id }`,
			value: option,
			label: document.title || __( '(untitled)', 'cortext' ),
		};
	} );
}

export function getMentionCompletion( option ) {
	if ( option?.kind === 'property' ) {
		// Trailing space for the same reason as mentions below.
		return (
			<>
				<span
					className={ PROPERTY_CLASS }
					{ ...{
						[ PROPERTY_ATTRIBUTE ]: option.key,
						...( option.empty
							? { [ PROPERTY_EMPTY_ATTRIBUTE ]: 'true' }
							: {} ),
					} }
					// Markup built by `propertyMarkup`, which escapes values.
					dangerouslySetInnerHTML={ { __html: option.html } }
				/>{ ' ' }
			</>
		);
	}
	if ( option?.kind !== 'document' ) {
		return '';
	}

	const { id, title, url } = option;
	const label = title || __( '(untitled)', 'cortext' );
	// Trailing space so the caret lands on a text position after the atomic
	// mention. Without it the caret cannot sit after a `contentEditable=false`
	// anchor at the end of a block, and typing stops.
	return (
		<>
			<a
				className="cortext-mention"
				data-crtxt-mention={ String( id ) }
				href={ url }
			>
				{ label }
			</a>{ ' ' }
		</>
	);
}

export function getMentionOptionLabel( option ) {
	return option?.title || __( '(untitled)', 'cortext' );
}

export const mentionCompleter = {
	name: MENTION_COMPLETER_NAME,
	triggerPrefix: '@',
	useItems: useMentionItems,
	getOptionCompletion: getMentionCompletion,
};

// Cortext uses `@` for document mentions. Remove the other `@` completers
// (usually core user mentions), then add ours once.
export function withCortextMentionCompleter( completers ) {
	const withoutMentionPrefix = completers.filter(
		( completer ) =>
			completer?.name !== MENTION_COMPLETER_NAME &&
			completer?.triggerPrefix !== '@'
	);
	return [ mentionCompleter, ...withoutMentionPrefix ];
}

addFilter(
	'editor.Autocomplete.completers',
	'cortext/mention-completer',
	withCortextMentionCompleter
);
