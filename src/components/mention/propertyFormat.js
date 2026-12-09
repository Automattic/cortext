import { registerFormatType } from '@wordpress/rich-text';
import { __ } from '@wordpress/i18n';

import {
	PROPERTY_ATTRIBUTE,
	PROPERTY_CLASS,
	PROPERTY_EMPTY_ATTRIBUTE,
	PROPERTY_FORMAT,
	PROPERTY_MISSING_ATTRIBUTE,
} from './constants';

// A reference to one of the row's properties inside its text. The text is a
// snapshot of the value: `CortextMentions` keeps it current in the editor and
// `PropertyRenderer` resolves it again on the public page.
registerFormatType( PROPERTY_FORMAT, {
	title: __( 'Property', 'cortext' ),
	tagName: 'span',
	className: PROPERTY_CLASS,
	attributes: {
		key: PROPERTY_ATTRIBUTE,
		empty: PROPERTY_EMPTY_ATTRIBUTE,
		missing: PROPERTY_MISSING_ATTRIBUTE,
	},
	contentEditable: false,
	edit: () => null,
} );
