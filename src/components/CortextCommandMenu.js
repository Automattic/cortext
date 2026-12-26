import { Command, useCommandState } from 'cmdk';

import { Modal, TextHighlight } from '@wordpress/components';
import { useDispatch, useSelect } from '@wordpress/data';
import { useEffect, useRef, isValidElement } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';
import { Icon, search as inputIcon } from '@wordpress/icons';
import {
	store as keyboardShortcutsStore,
	useShortcut,
} from '@wordpress/keyboard-shortcuts';
import { store as commandsStore } from '@wordpress/commands';

import useMediaQuery from '../hooks/useMediaQuery';

// tech-debt.md#td-command-palette-host-glue: @wordpress/commands has no custom group API. Keep the
// upstream store/hooks, but render the menu locally so documents and commands
// can share it, in sections of their own.
const ITEM_ID_PREFIX = 'command-palette-item-';
// Narrower viewports keep the single-column palette and skip the preview.
const PREVIEW_MEDIA_QUERY = '(min-width: 782px)';
const commandMenuLabel = __( 'Search or run a command', 'cortext' );
const inputPlaceholder = __( 'Search or run a command', 'cortext' );

function isRawSvgIconElement( icon ) {
	return (
		isValidElement( icon ) &&
		icon.props?.xmlns === 'http://www.w3.org/2000/svg' &&
		!! icon.props?.viewBox
	);
}

export function CommandIcon( { icon } ) {
	if ( ! icon ) {
		return null;
	}
	if ( isRawSvgIconElement( icon ) ) {
		return <Icon icon={ icon } size={ 16 } />;
	}
	if ( isValidElement( icon ) ) {
		return icon;
	}
	return <Icon icon={ icon } size={ 16 } />;
}

function Pieces( { pieces } ) {
	return pieces.map( ( { text, match }, index ) =>
		match ? <mark key={ index }>{ text }</mark> : text
	);
}

function PaletteItem( { entry, search } ) {
	return (
		<Command.Item
			id={ `${ ITEM_ID_PREFIX }${ entry.value.toLowerCase() }` }
			value={ entry.value }
			onSelect={ entry.run }
		>
			<div
				className={ [
					'commands-command-menu__item',
					entry.icon ? 'has-icon' : null,
				]
					.filter( Boolean )
					.join( ' ' ) }
			>
				<CommandIcon icon={ entry.icon } />
				<div className="commands-command-menu__item-main">
					<span className="cortext-command-palette__title">
						<span className="commands-command-menu__item-label">
							{ entry.labelPieces ? (
								<Pieces pieces={ entry.labelPieces } />
							) : (
								<TextHighlight
									text={ entry.label }
									highlight={ search }
								/>
							) }
						</span>
						{ entry.location && (
							<span className="cortext-command-palette__location">
								{ entry.location }
							</span>
						) }
					</span>
					{ entry.description && (
						<span className="commands-command-menu__item-description">
							<TextHighlight
								text={ entry.description }
								highlight={ search }
							/>
						</span>
					) }
					{ entry.details && (
						<span className="commands-command-menu__item-description">
							{ entry.details }
						</span>
					) }
					{ entry.lines?.map( ( { label, pieces }, index ) => (
						<span
							key={ index }
							className="commands-command-menu__item-description cortext-command-palette__snippet"
						>
							{ label && (
								<span className="cortext-command-palette__snippet-label">
									{ sprintf(
										/* translators: %s: where the search was found, like "Link", "Image" or a property's name. What it says there comes after. */
										__( '%s:', 'cortext' ),
										label
									) }{ ' ' }
								</span>
							) }
							<Pieces pieces={ pieces } />
						</span>
					) ) }
				</div>
				{ entry.hint && (
					<span className="cortext-command-palette__hint">
						{ entry.hint }
					</span>
				) }
			</div>
		</Command.Item>
	);
}

function CommandInput( {
	search,
	setSearch,
	placeholder,
	onBackspace,
	focusKey,
} ) {
	const commandMenuInput = useRef();
	const selectedValue = useCommandState( ( state ) => state.value );
	const selectedItemId = selectedValue
		? `${ ITEM_ID_PREFIX }${ selectedValue.toLowerCase() }`
		: null;

	useEffect( () => {
		commandMenuInput.current?.focus();
	}, [ focusKey ] );

	return (
		<Command.Input
			ref={ commandMenuInput }
			value={ search }
			onValueChange={ setSearch }
			placeholder={ placeholder ?? inputPlaceholder }
			aria-activedescendant={ selectedItemId }
			onKeyDown={ ( event ) => {
				if (
					event.key === 'Backspace' &&
					event.currentTarget.selectionEnd === 0
				) {
					onBackspace?.( event );
				}
			} }
		/>
	);
}

function PaletteSections( { sections, search } ) {
	return sections.map( ( { id, heading, entries } ) => (
		<Command.Group
			key={ id }
			value={ id }
			className={ `cortext-command-palette__group cortext-command-palette__group--${ id }` }
			heading={ heading }
		>
			{ entries.map( ( entry ) => (
				<PaletteItem
					key={ entry.value }
					entry={ entry }
					search={ search }
				/>
			) ) }
		</Command.Group>
	) );
}

function PaletteFooter( { shortcuts } ) {
	return (
		<div className="cortext-command-palette__footer" aria-hidden="true">
			{ shortcuts.map( ( { keys, label } ) => (
				<span key={ label }>
					<kbd>{ keys }</kbd> { label }
				</span>
			) ) }
		</div>
	);
}

/**
 * The palette's window: the search field, the list and the preview. What it
 * lists, and in what order, is decided by CommandPalette.
 *
 * @param {Object}   props
 * @param {string}   props.search                Current search.
 * @param {Function} props.setSearch             Sets the search.
 * @param {Object[]} props.sections              Sections to list, each with
 *                                               its `id`, `heading` and
 *                                               `entries`.
 * @param {?string}  props.note                  Line shown above the list.
 * @param {Object[]} props.shortcuts             Keys the footer explains.
 * @param {string}   props.selectedValue         Highlighted entry.
 * @param {Function} props.onSelectedValueChange Sets the highlighted entry.
 * @param {Function} props.onKeyDown             Handles keys before the list.
 * @param {Function} props.onPointerMove         Called when the pointer moves
 *                                               over the list.
 * @param {*}        props.previewPane           Preview beside the list.
 * @param {?Object}  props.prompt                Prompt shown over the list.
 * @param {Function} props.onLeavePrompt         Goes back from the prompt.
 * @param {*}        props.filterBar             Filters below the search.
 * @param {Function} props.onRemoveLastFilter    Backspace before the text.
 * @param {number}   props.inputFocusKey         Changes to focus the input.
 */
export default function CortextCommandMenu( {
	search = '',
	setSearch = () => {},
	sections = [],
	note = null,
	shortcuts = [],
	selectedValue,
	onSelectedValueChange = () => {},
	onKeyDown,
	onPointerMove,
	previewPane = null,
	prompt = null,
	onLeavePrompt = () => {},
	filterBar = null,
	onRemoveLastFilter = null,
	inputFocusKey = 0,
} = {} ) {
	const { registerShortcut } = useDispatch( keyboardShortcutsStore );
	const { open, close } = useDispatch( commandsStore );
	const paletteIsOpen = useSelect(
		( select ) => select( commandsStore ).isOpen(),
		[]
	);
	const hasRoomForPreview = useMediaQuery( PREVIEW_MEDIA_QUERY );
	const preview = hasRoomForPreview && ! prompt ? previewPane : null;

	useEffect( () => {
		registerShortcut( {
			name: 'core/commands',
			category: 'global',
			description: __( 'Open the command palette.' ),
			keyCombination: {
				modifier: 'primary',
				character: 'k',
			},
		} );
	}, [ registerShortcut ] );

	useShortcut(
		'core/commands',
		( event ) => {
			if ( event.defaultPrevented ) {
				return;
			}

			event.preventDefault();
			if ( paletteIsOpen ) {
				close();
			} else {
				open();
			}
		},
		{ bindGlobal: true }
	);

	const closeAndReset = () => {
		setSearch( '' );
		close();
	};

	if ( ! paletteIsOpen ) {
		return false;
	}

	return (
		<Modal
			className={ [
				'commands-command-menu',
				preview ? 'is-previewing' : null,
				filterBar ? 'has-filter-bar' : null,
			]
				.filter( Boolean )
				.join( ' ' ) }
			overlayClassName="commands-command-menu__overlay"
			// Escape inside a prompt goes back to the full list, and a click
			// outside closes the palette. Modal passes the keydown event for
			// Escape and no event for a click on the overlay.
			onRequestClose={ ( event ) =>
				prompt && event?.type === 'keydown'
					? onLeavePrompt()
					: closeAndReset()
			}
			__experimentalHideHeader
			size={ preview ? 'large' : 'medium' }
			contentLabel={ __( 'Command palette' ) }
		>
			<div className="commands-command-menu__container">
				<Command
					label={ commandMenuLabel }
					loop
					// The sections come filtered and in order.
					shouldFilter={ false }
					onKeyDown={ onKeyDown }
					value={ selectedValue }
					onValueChange={ onSelectedValueChange }
				>
					<div className="commands-command-menu__header">
						<Icon
							className="commands-command-menu__header-search-icon"
							icon={ inputIcon }
						/>
						<CommandInput
							key={ prompt ? 'prompt' : 'root' }
							search={ search }
							setSearch={ setSearch }
							placeholder={ prompt?.placeholder }
							onBackspace={ ( event ) => {
								if ( prompt && ! search ) {
									event.preventDefault();
									onLeavePrompt();
								}
								// Holding the key to clear the text stops there.
								if ( ! prompt && ! event.repeat ) {
									onRemoveLastFilter?.();
								}
							} }
							focusKey={ inputFocusKey }
						/>
					</div>
					{ filterBar }
					{ /* Keep the list directly under cmdk because upstream
					     styles use child selectors. */ }
					<Command.List
						label={ __( 'Command suggestions' ) }
						// Before the entry under the pointer is highlighted.
						onPointerMoveCapture={ onPointerMove }
					>
						{ note && ! prompt && (
							<p className="cortext-command-palette__note">
								{ note }
							</p>
						) }
						{ prompt ? (
							prompt.renderItems( {
								search,
								close,
								selectValue: onSelectedValueChange,
							} )
						) : (
							<PaletteSections
								sections={ sections }
								search={ search }
							/>
						) }
					</Command.List>
					{ preview && (
						<div
							className="cortext-command-palette__preview"
							aria-hidden="true"
							inert="true"
						>
							{ preview }
						</div>
					) }
					{ shortcuts.length > 0 && ! prompt && (
						<PaletteFooter shortcuts={ shortcuts } />
					) }
				</Command>
			</div>
		</Modal>
	);
}
