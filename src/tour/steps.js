import { __, sprintf } from '@wordpress/i18n';
import { displayShortcut } from '@wordpress/keycodes';

import TourSettings from './TourSettings';
import { DOCUMENT_TRAITS_CHANGED_EVENT } from '../hooks/documentTraitsInvalidation';
import {
	COMMAND_PALETTE_OPENED_EVENT,
	DOCUMENT_CREATED_EVENT,
	DOCUMENT_OPENED_EVENT,
} from '../hooks/productEvents';

const FEEDBACK_URL = 'https://github.com/Automattic/cortext';

const feedbackLink = () => ( {
	href: FEEDBACK_URL,
	label: __( 'Share feedback on GitHub', 'cortext' ),
} );

// A document that is open to work on, not one in Trash or Archived.
function isLiveDocument( { screen, lifecycle, isCollection }, collection ) {
	return screen === 'document' && ! lifecycle && isCollection === collection;
}

// The tour, in the order steps take priority. Each step says where it
// belongs (`when`), what it points at (`anchor`, a selector in the shell or
// in the editor canvas; none centers the step) and which event finishes it
// without pressing Next (`completeOn`). Intro steps run in order from the
// first visit; the rest wait for their screen. `settings` adds controls
// worth picking before going further. The `last` step waits until every step
// that isn't `optional` is done: not everyone has an empty workspace or opens
// Import.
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
		settings: TourSettings,
		nextLabel: () => __( 'Show me around', 'cortext' ),
	},
	{
		id: 'demo-content',
		optional: true,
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
		id: 'collection',
		when: ( context ) => isLiveDocument( context, true ),
		anchor: [ { selector: '.cortext-data-view', canvas: true } ],
		title: () => __( 'This is a collection', 'cortext' ),
		body: () =>
			__(
				'It’s made of the documents that share its trait. This page is where you set up that trait’s properties and look at its documents.',
				'cortext'
			),
	},
	{
		id: 'properties',
		when: ( context ) => isLiveDocument( context, true ),
		anchor: [
			{
				selector: '.cortext-column-header-actions--add',
				canvas: true,
			},
		],
		title: () => __( 'Add properties', 'cortext' ),
		body: () =>
			__(
				'Every document with this trait gets its properties, like a date or a status. Add one here.',
				'cortext'
			),
	},
	{
		id: 'relation',
		optional: true,
		when: () => true,
		anchor: [
			{
				selector:
					'.cortext-add-field-popover__type-button[data-field-type="relation"], .cortext-add-field-popover__type-button[data-field-type="rollup"]',
				all: true,
			},
		],
		placement: 'right-start',
		title: () => __( 'Link documents together', 'cortext' ),
		body: () =>
			__(
				'A Relation connects documents across collections, like each album and its label. A Rollup then counts or adds up what’s on the other side.',
				'cortext'
			),
	},
	{
		id: 'peek',
		when: ( context ) => isLiveDocument( context, true ),
		anchor: [
			{
				selector: 'tbody tr:first-child .cortext-title-cell',
				canvas: true,
			},
		],
		completeOn: DOCUMENT_OPENED_EVENT,
		title: () => __( 'Open any document', 'cortext' ),
		body: () =>
			__(
				'Every row is a document of its own. Hover one and click “Open” to read and write in it.',
				'cortext'
			),
	},
	{
		id: 'add-trait',
		when: ( context ) => isLiveDocument( context, false ),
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
				'A trait gives this document properties, and it shows up in that trait’s collection too. Look for “Add trait” here.',
				'cortext'
			),
	},
	{
		id: 'mentions',
		when: ( context ) => isLiveDocument( context, false ),
		anchor: [
			{
				selector: '.is-root-container > p.wp-block-paragraph',
				canvas: true,
			},
			{
				selector: '.block-editor-default-block-appender',
				canvas: true,
			},
		],
		title: () => __( 'Link as you write', 'cortext' ),
		body: () =>
			__(
				'Type @ to link another document, or # to give this one a trait.',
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
				'Any document can have any of these traits. Open one to go to its collection.',
				'cortext'
			),
	},
	{
		id: 'trash',
		optional: true,
		when: ( { lifecycle } ) => lifecycle === 'trash',
		anchor: [
			{
				selector:
					'.cortext-sidebar__lifecycle:has(.cortext-lifecycle__items) .cortext-lifecycle__header',
			},
		],
		placement: 'right-start',
		title: () => __( 'What’s in Trash', 'cortext' ),
		body: () =>
			__(
				'Documents stay here for 30 days, then they’re deleted for good. Restore one to put it back where it was.',
				'cortext'
			),
	},
	{
		id: 'archived',
		optional: true,
		when: ( { lifecycle } ) => lifecycle === 'archived',
		anchor: [
			{
				selector:
					'.cortext-sidebar__lifecycle:has(.cortext-lifecycle__items) .cortext-lifecycle__header',
			},
		],
		placement: 'right-start',
		title: () => __( 'Archived documents', 'cortext' ),
		body: () =>
			__(
				'They’re read only and stay out of the sidebar and search. Unarchive one to bring it back.',
				'cortext'
			),
	},
	{
		id: 'import',
		optional: true,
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
		when: ( { navigations, settled } ) => navigations >= 3 && settled,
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
	{
		id: 'wrap-up',
		last: true,
		when: () => true,
		title: () => __( 'That’s the tour', 'cortext' ),
		body: () =>
			__(
				'To see it again, open the command palette and run “Take the tour”. And tell us what you’d like Cortext to do next.',
				'cortext'
			),
		link: feedbackLink,
		nextLabel: () => __( 'Done', 'cortext' ),
	},
];

export default STEPS;
