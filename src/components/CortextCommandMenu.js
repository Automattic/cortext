import { Command, useCommandState } from 'cmdk';

import { Modal, TextHighlight } from '@wordpress/components';
import { useDispatch, useSelect } from '@wordpress/data';
import { useEffect, useRef, isValidElement } from '@wordpress/element';
import { __ } from '@wordpress/i18n';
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
					{ entry.snippet && (
						<span className="commands-command-menu__item-description cortext-command-palette__snippet">
							<Pieces pieces={ entry.snippet } />
						</span>
					) }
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
	onEmptyBackspace,
	onLeaveStart,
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
				const { selectionStart, selectionEnd } = event.currentTarget;
				const isAtStart = selectionStart === 0 && selectionEnd === 0;
				if ( event.key === 'ArrowLeft' && isAtStart && onLeaveStart ) {
					event.preventDefault();
					onLeaveStart();
				}
				if (
					event.key === 'Backspace' &&
					isAtStart &&
					onEmptyBackspace
				) {
					event.preventDefault();
					onEmptyBackspace();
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
 * @param {string}   props.search                  Current search.
 * @param {Function} props.setSearch               Sets the search.
 * @param {Object[]} props.sections                Sections to list, each with
 *                                                 its `id`, `heading` and
 *                                                 `entries`.
 * @param {?string}  props.note                    Line shown above the list.
 * @param {Object[]} props.shortcuts               Keys the footer explains.
 * @param {boolean}  props.isDocumentSearchPending Whether results are on
 *                                                 their way.
 * @param {string}   props.selectedValue           Highlighted entry.
 * @param {Function} props.onSelectedValueChange   Sets the highlighted entry.
 * @param {Function} props.onKeyDown               Handles keys before the list.
 * @param {Function} props.onPointerMove           Called when the pointer moves
 *                                                 over the list.
 * @param {*}        props.previewPane             Preview beside the list.
 * @param {?Object}  props.prompt                  Prompt shown over the list.
 * @param {Function} props.onLeavePrompt           Goes back from the prompt.
 * @param {*}        props.filterTokens            Filters inside the search box.
 * @param {*}        props.filterBar               Filters below it.
 * @param {*}        props.filterPicker            List that sets a filter.
 * @param {Function} props.onRemoveLastFilter      Backspace before the text.
 * @param {Function} props.onEnterFilters          Left arrow before the text.
 * @param {number}   props.inputFocusKey           Changes to focus the input.
 * @param {Object}   props.containerRef            The palette's box.
 */
export default function CortextCommandMenu( {
	search = '',
	setSearch = () => {},
	sections = [],
	note = null,
	shortcuts = [],
	isDocumentSearchPending = false,
	selectedValue,
	onSelectedValueChange = () => {},
	onKeyDown,
	onPointerMove,
	previewPane = null,
	prompt = null,
	onLeavePrompt = () => {},
	filterTokens = null,
	filterBar = null,
	filterPicker = null,
	onRemoveLastFilter = null,
	onEnterFilters = null,
	inputFocusKey = 0,
	containerRef,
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
			<div
				ref={ containerRef }
				className="commands-command-menu__container"
			>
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
						{ filterTokens }
						<CommandInput
							key={ prompt ? 'prompt' : 'root' }
							search={ search }
							setSearch={ setSearch }
							placeholder={ prompt?.placeholder }
							onEmptyBackspace={
								prompt ? onLeavePrompt : onRemoveLastFilter
							}
							onLeaveStart={ onEnterFilters }
							focusKey={ inputFocusKey }
						/>
					</div>
					{ filterBar }
					{ /* Keep the list directly under cmdk because upstream
					     styles use child selectors. */ }
					<Command.List
						label={ __( 'Command suggestions' ) }
						onPointerMove={ onPointerMove }
					>
						{ search && ! isDocumentSearchPending && ! prompt && (
							<Command.Empty>
								{ __( 'Nothing matches.', 'cortext' ) }
							</Command.Empty>
						) }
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
				{ filterPicker }
			</div>
		</Modal>
	);
}
