import { __, sprintf } from '@wordpress/i18n';
import { displayShortcut } from '@wordpress/keycodes';

import TourSettings from './TourSettings';
import UsageStatsToggle from '../components/UsageStatsToggle';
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
		title: () => __( 'Welcome aboard!', 'cortext' ),
		body: () =>
			__(
				'Everything you write and track, in one place. Fair warning, we’re still in beta: play with test content first, and shout when something feels off.',
				'cortext'
			),
		link: feedbackLink,
		settings: UsageStatsToggle,
		nextLabel: () => __( 'Let’s go', 'cortext' ),
	},
	{
		id: 'look',
		intro: true,
		when: () => true,
		title: () => __( 'Make it yours', 'cortext' ),
		body: () =>
			__(
				'Pick a look and a mode. Everything behind this card changes as you click, and Appearance in the sidebar has the rest.',
				'cortext'
			),
		settings: TourSettings,
		nextLabel: () => __( 'Looks good', 'cortext' ),
	},
	{
		id: 'demo-content',
		optional: true,
		intro: true,
		when: ( { screen } ) => screen === 'empty',
		anchor: [ { selector: '.cortext-canvas__empty-actions' } ],
		title: () => __( 'Empty in here!', 'cortext' ),
		body: () =>
			__(
				'Fill it with demo content to see Cortext in action, bring your stuff from Notion, or start fresh.',
				'cortext'
			),
		nextLabel: () => __( 'Start fresh', 'cortext' ),
	},
	{
		id: 'create-document',
		intro: true,
		when: () => true,
		anchor: [ { selector: '.cortext-sidebar__split-action-primary' } ],
		placement: 'right-start',
		completeOn: DOCUMENT_CREATED_EVENT,
		title: () => __( 'Your first document', 'cortext' ),
		body: () =>
			__(
				'Notes, plans, recipes: they’re all documents here. Hit + and give it a go.',
				'cortext'
			),
	},
	{
		id: 'collection',
		when: ( context ) => isLiveDocument( context, true ),
		anchor: [ { selector: '.cortext-data-view', canvas: true } ],
		title: () => __( 'A collection!', 'cortext' ),
		body: () =>
			__(
				'Think of it as a home for documents that share a trait. Set it up here and watch them all line up.',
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
		title: () => __( 'What do you want to track?', 'cortext' ),
		body: () =>
			__(
				'A date, a status, a price? Add a property and every document here gets it, no copy-paste needed.',
				'cortext'
			),
	},
	{
		id: 'relation',
		optional: true,
		when: ( context ) => isLiveDocument( context, true ),
		anchor: [
			{
				selector:
					'.cortext-add-field-popover__type-button[data-field-type="relation"], .cortext-add-field-popover__type-button[data-field-type="rollup"]',
				all: true,
			},
		],
		placement: 'right-start',
		title: () => __( 'Things are better together', 'cortext' ),
		body: () =>
			__(
				'Link an album to its label with a Relation, then let a Rollup do the math on the other side.',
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
		title: () => __( 'Peek inside', 'cortext' ),
		body: () =>
			__(
				'Each row hides a whole document. Hover and hit “Open” to see what’s in there.',
				'cortext'
			),
	},
	{
		id: 'templates',
		optional: true,
		when: ( context ) => isLiveDocument( context, true ),
		anchor: [
			{
				selector: '.cortext-data-view__new-row-template-menu',
				canvas: true,
			},
		],
		title: () => __( 'Writing the same thing again?', 'cortext' ),
		body: () =>
			__(
				'Save it as a template and start new documents from it. They all live in this menu.',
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
		title: () => __( 'Is this a Book? A Person? A Task?', 'cortext' ),
		body: () =>
			__(
				'Add a trait and this document picks up its properties and joins its collection.',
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
		title: () => __( 'Two handy shortcuts', 'cortext' ),
		body: () =>
			__(
				'@ links a document, # adds a trait. Try them while you type!',
				'cortext'
			),
	},
	{
		id: 'traits',
		when: ( { screen } ) => screen === 'traits',
		anchor: [ { selector: '.cortext-traits-pane h2' } ],
		title: () => __( 'Your traits, all lined up', 'cortext' ),
		body: () =>
			__(
				'Mix and match them on any document. Click one to visit its collection.',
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
		title: () => __( 'Oops, didn’t mean to?', 'cortext' ),
		body: () =>
			__(
				'You’ve got 30 days to bring things back. Restore puts them right where they were.',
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
		title: () => __( 'Done, but worth keeping', 'cortext' ),
		body: () =>
			__(
				'They’re tucked away here, read only. Unarchive brings one back to life.',
				'cortext'
			),
	},
	{
		id: 'import',
		optional: true,
		when: ( { screen } ) => screen === 'import',
		anchor: [
			{ selector: '.cortext-import-sources' },
			{ selector: '.cortext-import-pane__form' },
		],
		title: () => __( 'Bring your stuff', 'cortext' ),
		body: () =>
			__(
				'Connect Notion and we’ll carry your pages over as documents and collections.',
				'cortext'
			),
	},
	{
		id: 'command-palette',
		when: ( { navigations, settled } ) => navigations >= 3 && settled,
		anchor: [ { selector: '.cortext-sidebar__quick-action--search' } ],
		placement: 'right-start',
		completeOn: COMMAND_PALETTE_OPENED_EVENT,
		title: () => __( 'Fast as a keystroke', 'cortext' ),
		body: () =>
			sprintf(
				/* translators: %s: keyboard shortcut, e.g. ⌘K */
				__(
					'%s, type a few letters, and you’re there. Commands live here too.',
					'cortext'
				),
				displayShortcut.primary( 'k' )
			),
	},
	{
		id: 'wrap-up',
		last: true,
		when: () => true,
		title: () => __( 'You’re all set', 'cortext' ),
		body: () =>
			__(
				'Run “Take the tour” from the command palette anytime. Ideas or bugs? We’re all ears.',
				'cortext'
			),
		link: feedbackLink,
		nextLabel: () => __( 'Done', 'cortext' ),
	},
];

export default STEPS;
