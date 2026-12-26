// Turns a property value into the markup an inline property reference shows,
// so it reads like the properties panel: options as colored chips, relations
// as reference chips, checkboxes as a check, and URLs, phone numbers and
// files as links.
//
// The public page builds the same markup in `PropertyText::format_markup()`. Both
// sides run `tests/fixtures/property-markup.json`, so a change to one side
// needs the same change on the other. Only a row's published page links
// related documents (`link_relations` there); the editor never does.
import { escapeAttribute, escapeHTML } from '@wordpress/escape-html';
import { decodeEntities } from '@wordpress/html-entities';
import { __ } from '@wordpress/i18n';

import { filesFromValue } from '../components/fields/FilesPreview';
import { resolveDisplayColor } from '../components/fields/optionPalette';
import {
	SYSTEM_PROPERTY_KEYS,
	formatPropertyText,
	isChecked,
	propertyText,
	propertyTextConfig,
	propertyValue,
} from './propertyText';
import {
	linkAddress,
	showsUrlTitle,
	urlLabel,
	urlTitleFromMeta,
} from './urlLabel';
import { readUrlTitle } from './urlTitles';

// Text properties are saved HTML-encoded; decode before escaping so `a < b`
// doesn't come out as `a &amp;lt; b`.
function text( value ) {
	return escapeHTML( decodeEntities( String( value ) ) );
}

// Opens elsewhere, like the panel's links, so a click in the editor doesn't
// navigate the canvas away.
function link( url, label, title = '' ) {
	const titleAttribute = title
		? ` title="${ escapeAttribute( title ) }"`
		: '';
	return `<a class="cortext-property__link" href="${ escapeAttribute(
		url
	) }"${ titleAttribute } target="_blank" rel="noopener noreferrer">${ text(
		label
	) }</a>`;
}

function chip( value, elements = [] ) {
	const element = elements.find( ( entry ) =>
		typeof entry === 'string'
			? entry === value
			: String( entry?.value ?? '' ) === value
	);
	const label =
		typeof element === 'object' && element
			? String( element.label ?? element.value )
			: value;
	const color = resolveDisplayColor(
		typeof element === 'object' ? element?.color : undefined,
		label
	);
	const modifier = color === 'default' ? 'neutral' : color;
	return `<span class="cortext-chip cortext-chip--${ modifier }">${ text(
		label
	) }</span>`;
}

/**
 * Builds the markup for a typed value.
 *
 * @param {*}      value  Typed value, as found in `cortext_hydrated_meta`.
 * @param {Object} config `type` (display type), optional `format` and `elements`.
 * @return {string} Markup, or '' for an empty value.
 */
export function formatPropertyMarkup( value, config ) {
	const type = config?.type ?? 'text';

	if ( type === 'checkbox' && ! Array.isArray( value ) ) {
		const checked = isChecked( value ?? '' );
		// The Yes/No stays in the text, visually hidden, so feeds, excerpts
		// and screen readers still read it.
		return `<span class="cortext-property__check${
			checked ? ' is-checked' : ''
		}"><span class="cortext-property__hidden">${ text(
			checked ? __( 'Yes', 'cortext' ) : __( 'No', 'cortext' )
		) }</span></span>`;
	}

	if ( value === null || value === undefined || value === '' ) {
		return '';
	}

	if ( type === 'select' || type === 'multiselect' ) {
		const values = ( Array.isArray( value ) ? value : [ value ] )
			.filter( ( entry ) => entry !== null && entry !== '' )
			.map( String );
		return values
			.map( ( entry ) => chip( entry, config.elements ) )
			.join( ' ' );
	}

	if ( type === 'relation' ) {
		return ( Array.isArray( value ) ? value : [] )
			.map(
				( ref ) =>
					`<span class="cortext-property__relation">${ text(
						ref?.title?.raw || __( '(untitled)', 'cortext' )
					) }</span>`
			)
			.join( ' ' );
	}

	if ( type === 'files' ) {
		return filesFromValue( value )
			.filter( ( file ) => file.filename )
			.map( ( file ) =>
				file.url
					? link( file.url, file.filename )
					: text( file.filename )
			)
			.join( ', ' );
	}

	// Rollups that show the original values: one piece per value, like the
	// text version joins them.
	if ( Array.isArray( value ) ) {
		return value
			.map( ( entry ) => formatPropertyMarkup( entry, config ) )
			.filter( Boolean )
			.join( ', ' );
	}

	const url = type === 'url' ? linkAddress( value ) : '';
	if ( url ) {
		return showsUrlTitle( type, config.format )
			? link( url, urlLabel( url, config.url_title ), url )
			: link( url, url );
	}

	if ( type === 'phone' ) {
		// Dials the digits, like the panel's phone link.
		const phone = String( value ).trim();
		const dialable = phone.replace( /[^\d+]/g, '' );
		if ( /\d/.test( dialable ) ) {
			return `<a class="cortext-property__link" href="tel:${ escapeAttribute(
				dialable
			) }">${ text( phone ) }</a>`;
		}
	}

	const formatted = formatPropertyText( value, config );
	return formatted ? text( formatted ) : '';
}

/**
 * The markup for one of a row's properties.
 *
 * @param {Object} field  Field from `mapField` or `systemFields`.
 * @param {Object} record Edited row record.
 * @return {string} Markup, or '' for an empty value.
 */
export function propertyMarkup( field, record ) {
	if ( SYSTEM_PROPERTY_KEYS.includes( field.id ) ) {
		const value = propertyText( field, record );
		return value ? text( value ) : '';
	}
	const value = propertyValue( field, record );
	const config = propertyTextConfig( field );
	if ( showsUrlTitle( config.type, config.format ) ) {
		config.url_title = (
			readUrlTitle( record?.id, field.id, linkAddress( value ) ) ??
			urlTitleFromMeta( record?.cortext_hydrated_meta, field.id, value )
		)?.title;
	}
	return formatPropertyMarkup( value, config );
}
