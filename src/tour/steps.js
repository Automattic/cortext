import { __, sprintf } from '@wordpress/i18n';
import { displayShortcut } from '@wordpress/keycodes';

import { DOCUMENT_TRAITS_CHANGED_EVENT } from '../hooks/documentTraitsInvalidation';
import {
	COMMAND_PALETTE_OPENED_EVENT,
	DOCUMENT_CREATED_EVENT,
} from '../hooks/productEvents';

const FEEDBACK_URL = 'https://github.com/Automattic/cortext';

const feedbackLink = () => ( {
	href: FEEDBACK_URL,
	label: __( 'Share feedback on GitHub', 'cortext' ),
} );

// The tour, in the order steps take priority. Each step says where it
// belongs (`when`), what it points at (`anchor`, a selector in the shell or
// in the editor canvas; none centers the step) and which event finishes it
// without pressing Next (`completeOn`). Intro steps run in order from the
// first visit; the rest wait for their screen.
const STEPS = [
	{
		id: 'welcome',
		intro: true,
		when: () => true,
		title: () => __( 'Welcome to Cortext', 'cortext' ),
		body: () =>
			__(
				'Your documents and collections, all in one place. Cortext is still in beta, so expect rough edges: start with test content, and tell us what breaks or feels off.',
				'cortext'
			),
		link: feedbackLink,
		nextLabel: () => __( 'Show me around', 'cortext' ),
	},
	{
		id: 'demo-content',
		intro: true,
		when: ( { screen } ) => screen === 'empty',
		anchor: [
			{ selector: '.cortext-canvas__empty-actions .components-button' },
		],
		title: () => __( 'Want something to play with?', 'cortext' ),
		body: () =>
			__(
				'Add demo content to see how Cortext works with real documents, or start from scratch.',
				'cortext'
			),
		nextLabel: () => __( 'Start from scratch', 'cortext' ),
	},
	{
		id: 'color-scheme',
		intro: true,
		when: () => true,
		anchor: [ { selector: '.cortext-sidebar__theme-toggle' } ],
		placement: 'top-start',
		title: () => __( 'Pick your look', 'cortext' ),
		body: () =>
			__(
				'Light, dark, or whatever your system uses. You can change it here anytime.',
				'cortext'
			),
	},
	{
		id: 'create-document',
		intro: true,
		when: () => true,
		anchor: [ { selector: '.cortext-sidebar__split-action-primary' } ],
		placement: 'right-start',
		completeOn: DOCUMENT_CREATED_EVENT,
		title: () => __( 'Create a document', 'cortext' ),
		body: () =>
			__(
				'Everything in Cortext is a document. Hit + to add one, and find them all here in the sidebar.',
				'cortext'
			),
	},
	{
		id: 'wrap-up',
		intro: true,
		when: () => true,
		title: () => __( 'That’s the basics', 'cortext' ),
		body: () =>
			__(
				'More tips will show up as you explore. To see them all again, open the command palette and run “Take the tour”.',
				'cortext'
			),
		link: feedbackLink,
		nextLabel: () => __( 'Done', 'cortext' ),
	},
	{
		id: 'collection',
		when: ( { screen, isCollection } ) =>
			screen === 'document' && isCollection === true,
		anchor: [ { selector: '.cortext-data-view', canvas: true } ],
		title: () => __( 'This is a collection', 'cortext' ),
		body: () =>
			__(
				'A collection keeps documents together and shows them as a table. Open any of them to write inside.',
				'cortext'
			),
	},
	{
		id: 'properties',
		when: ( { screen, isCollection } ) =>
			screen === 'document' && isCollection === true,
		anchor: [
			{
				selector: '.cortext-column-header-actions--add',
				canvas: true,
			},
		],
		title: () => __( 'Add properties', 'cortext' ),
		body: () =>
			__(
				'Properties describe every document in the collection, like a date or a status. Add one from here.',
				'cortext'
			),
	},
	{
		id: 'add-trait',
		when: ( { screen, isCollection } ) =>
			screen === 'document' && isCollection === false,
		anchor: [
			{
				selector:
					'.cortext-document-inspector__tools > .components-button',
			},
			{ selector: '.cortext-add-trait__button', canvas: true },
			{ selector: '[data-type="core/post-title"]', canvas: true },
		],
		completeOn: DOCUMENT_TRAITS_CHANGED_EVENT,
		title: () => __( 'Give it a trait', 'cortext' ),
		body: () =>
			__(
				'A trait gives this document the properties of a collection, and lists it there too. Look for “Add trait” here.',
				'cortext'
			),
	},
	{
		id: 'traits',
		when: ( { screen } ) => screen === 'traits',
		anchor: [ { selector: '.cortext-traits-pane h2' } ],
		title: () => __( 'All your traits', 'cortext' ),
		body: () =>
			__(
				'Every collection is also a trait you can add to any document. This is where you see them all.',
				'cortext'
			),
	},
	{
		id: 'import',
		when: ( { screen } ) => screen === 'import',
		anchor: [ { selector: '.cortext-import-pane__form' } ],
		title: () => __( 'Bring your Notion workspace', 'cortext' ),
		body: () =>
			__(
				'Connect Notion and your pages come over as documents and collections.',
				'cortext'
			),
	},
	{
		id: 'command-palette',
		when: ( { navigations } ) => navigations >= 3,
		anchor: [ { selector: '.cortext-sidebar__quick-action--search' } ],
		placement: 'right-start',
		completeOn: COMMAND_PALETTE_OPENED_EVENT,
		title: () => __( 'Jump anywhere', 'cortext' ),
		body: () =>
			sprintf(
				/* translators: %s: keyboard shortcut, e.g. ⌘K */
				__(
					'Search your documents or run a command from here. %s opens it from anywhere.',
					'cortext'
				),
				displayShortcut.primary( 'k' )
			),
	},
];

export default STEPS;
