// The `cortext/property` block bindings source: fills a block attribute with
// one of the row's properties, such as an image from a URL property or a
// button's link. Values update as the property changes.
//
// The server registers the same source in `includes/Editor/PropertyBindings.php`.
import { store as blockEditorStore } from '@wordpress/block-editor';
import {
	getBlockType,
	registerBlockBindingsSource,
	unregisterBlockBindingsSource,
} from '@wordpress/blocks';
import { store as coreStore } from '@wordpress/core-data';
import { useSelect } from '@wordpress/data';
import { store as editorStore } from '@wordpress/editor';
import { useEffect } from '@wordpress/element';
import { escapeHTML } from '@wordpress/escape-html';
import { __, sprintf } from '@wordpress/i18n';

import { parseDocumentIcon } from '../components/DocumentIcon';
import { propertyKey, propertyText } from '../utils/propertyText';
import { selectRowPropertyFields } from '../utils/rowPropertyFields';
import { TEMPLATE_POST_TYPE } from '../templates/actions';
import {
	selectRevisionPropertyValues,
	withRevisionPropertyValues,
} from '../hooks/revisionProperties';

export const PROPERTY_BINDINGS_SOURCE = 'cortext/property';

// Attributes that take the stored value as is, since locale formatting would
// break a link. Matches `PropertyBindings::RAW_ATTRIBUTES`.
const RAW_ATTRIBUTES = new Set( [ 'url', 'linkTarget', 'rel' ] );

// Rich text attributes read their value as HTML, so a value like
// `Fix <input> focus` has to be escaped to show as written.
function isRichText( blockName, attribute ) {
	const definition = getBlockType( blockName )?.attributes?.[ attribute ];
	return (
		definition?.type === 'rich-text' ||
		[ 'html', 'rich-text' ].includes( definition?.source )
	);
}

// The picker takes plain text, so a property whose name another collection of
// the row also uses gets its collection's name, and its icon when that's an
// emoji: "Status (🐞 Bugs)".
export function propertyFieldLabel( field ) {
	const trait = field.propertyTrait;
	if ( ! trait ) {
		return field.label;
	}
	const icon = parseDocumentIcon( trait.icon );
	const emoji = icon?.type === 'emoji' ? `${ icon.value } ` : '';
	return `${ field.label } (${ emoji }${ trait.title })`;
}

export const propertyBindingsSource = {
	name: PROPERTY_BINDINGS_SOURCE,
	label: __( 'Document property', 'cortext' ),
	usesContext: [ 'postId', 'postType' ],
	getValues( { select, context, clientId, bindings } ) {
		const fields =
			selectRowPropertyFields(
				select,
				context?.postId,
				context?.postType
			) ?? [];
		const blockName = select( blockEditorStore ).getBlockName( clientId );
		// A template has no values of its own: each row fills in its own, so
		// text shows the property's name as a blank, and links stay empty.
		const isTemplate = context?.postType === TEMPLATE_POST_TYPE;
		// A previewed revision shows the property values it stored.
		const record = isTemplate
			? null
			: withRevisionPropertyValues(
					select( coreStore ).getEditedEntityRecord(
						'postType',
						context?.postType,
						context?.postId
					),
					selectRevisionPropertyValues(
						select,
						context?.postType,
						context?.postId
					)
			  );
		const values = {};
		for ( const [ attribute, binding ] of Object.entries( bindings ) ) {
			const field = fields.find(
				( entry ) => propertyKey( entry ) === binding.args?.key
			);
			let text = '';
			if ( field && isTemplate ) {
				text = RAW_ATTRIBUTES.has( attribute )
					? ''
					: /* translators: %s: property name. */
					  sprintf( __( '[%s]', 'cortext' ), field.label );
			} else if ( field ) {
				text = propertyText( field, record, {
					raw: RAW_ATTRIBUTES.has( attribute ),
				} );
			}
			values[ attribute ] = isRichText( blockName, attribute )
				? escapeHTML( text )
				: text;
		}
		return values;
	},
	canUserEditValue: () => false,
	getFieldsList( { select, context } ) {
		return (
			selectRowPropertyFields(
				select,
				context?.postId,
				context?.postType
			) ?? []
		).map( ( field ) => ( {
			label: propertyFieldLabel( field ),
			type: 'string',
			args: { key: propertyKey( field ) },
		} ) );
	},
};

registerBlockBindingsSource( propertyBindingsSource );

// Loads the open document's properties as soon as the editor opens. Core
// caches the bindings picker's field list per `getFieldsList` function without
// watching the stores it reads, so a block selected before the properties load
// would never offer them. Registering the source again with a new function
// makes core read the list again. That renders every block again, so it only
// happens when the names or keys of the properties change.
export function PropertyBindingsFields() {
	const fieldsKey = useSelect( ( select ) => {
		const { getCurrentPostId, getCurrentPostType } = select( editorStore );
		const postId = getCurrentPostId();
		const fields = postId
			? selectRowPropertyFields( select, postId, getCurrentPostType() )
			: null;
		return fields
			?.map(
				( field ) =>
					`${ propertyKey( field ) }:${ propertyFieldLabel( field ) }`
			)
			.join( '\n' );
	}, [] );
	useEffect( () => {
		if ( ! fieldsKey ) {
			return;
		}
		unregisterBlockBindingsSource( PROPERTY_BINDINGS_SOURCE );
		registerBlockBindingsSource( {
			...propertyBindingsSource,
			getFieldsList: ( args ) =>
				propertyBindingsSource.getFieldsList( args ),
		} );
	}, [ fieldsKey ] );
	return null;
}
