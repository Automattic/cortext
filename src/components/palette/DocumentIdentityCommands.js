/**
 * Command palette actions that change the icon or cover of the open
 * document, through the same abilities agents use.
 */

import { useCommand } from '@wordpress/commands';
import { useEntityRecords } from '@wordpress/core-data';
import {
	useEffect,
	useLayoutEffect,
	useMemo,
	useState,
} from '@wordpress/element';
import { __ } from '@wordpress/i18n';
import { closeSmall, cover as coverIcon } from '@wordpress/icons';

import {
	documentTitle,
	listIconForRecord,
	useDocumentActions,
} from '../../documents';
import useDebouncedValue from '../../hooks/useDebouncedValue';
import DocumentIcon from '../DocumentIcon';
import { loadEmojiData, searchEmojis } from './emojiSearch';
import {
	CONTEXT,
	PromptItem,
	promptValue,
	useLastResults,
} from '../paletteCommandUtils';

const RESULTS = 20;

function useFirstChoiceSelected( values, selectValue ) {
	// New results take the highlight to the first one, so Enter picks the
	// best match instead of whatever was first before the search changed.
	useLayoutEffect( () => {
		if ( values.length > 0 ) {
			selectValue( promptValue( values[ 0 ] ) );
		}
	}, [ values, selectValue ] );
}

function EmojiChoices( { search, onPick, selectValue } ) {
	const [ data, setData ] = useState( null );
	useEffect( () => {
		let isMounted = true;
		loadEmojiData().then( ( loaded ) => isMounted && setData( loaded ) );
		return () => {
			isMounted = false;
		};
	}, [] );
	const emojis = useMemo(
		() => ( data ? searchEmojis( data, search, RESULTS ) : [] ),
		[ data, search ]
	);
	const values = useMemo(
		() => emojis.map( ( emoji ) => `emoji-${ emoji.id }` ),
		[ emojis ]
	);
	useFirstChoiceSelected( values, selectValue );

	return emojis.map( ( emoji ) => (
		<PromptItem
			key={ emoji.id }
			value={ `emoji-${ emoji.id }` }
			icon={
				<DocumentIcon
					icon={ JSON.stringify( {
						type: 'emoji',
						value: emoji.native,
					} ) }
					size={ 16 }
				/>
			}
			label={ emoji.name }
			onSelect={ () => onPick( emoji.native ) }
		/>
	) );
}

function CoverChoices( { record, search: typedSearch, onPick, selectValue } ) {
	const search = useDebouncedValue( typedSearch, 150 );
	// The same images the cover picker offers: the ones uploaded in Cortext.
	const query = useMemo(
		() => ( {
			search,
			media_type: 'image',
			cortext_origin: 1,
			per_page: RESULTS,
		} ),
		[ search ]
	);
	const { records: fetched } = useEntityRecords( 'root', 'media', query );
	const records = useLastResults( fetched );
	const images = useMemo(
		() =>
			( records ?? [] ).filter(
				( image ) => image.id !== record.featured_media
			),
		[ records, record.featured_media ]
	);
	const values = useMemo(
		() => images.map( ( image ) => `cover-${ image.id }` ),
		[ images ]
	);
	useFirstChoiceSelected( values, selectValue );

	return images.map( ( image ) => (
		<PromptItem
			key={ image.id }
			value={ `cover-${ image.id }` }
			icon={
				<DocumentIcon
					icon={ JSON.stringify( { type: 'image', id: image.id } ) }
					size={ 16 }
				/>
			}
			label={ documentTitle( image ) }
			onSelect={ () => onPick( image.id ) }
		/>
	) );
}

/**
 * Every document shows an icon and a cover, so these only depend on the
 * document being live, unlocked and editable by the user.
 *
 * @param {Object}   props
 * @param {Object}   props.record     Open document.
 * @param {boolean}  props.canChange  Whether the user can change it now.
 * @param {Function} props.run        Runs an action from the palette.
 * @param {Function} props.openPrompt Opens a palette prompt.
 */
export default function DocumentIdentityCommands( {
	record,
	canChange,
	run,
	openPrompt,
} ) {
	const actions = useDocumentActions();
	const hasIcon = Boolean( record.meta?.cortext_document_icon );
	const hasCover = record.featured_media > 0;

	useCommand( {
		name: 'cortext/action/change-icon',
		label: hasIcon
			? __( 'Change icon…', 'cortext' )
			: __( 'Add icon…', 'cortext' ),
		keywords: [ __( 'emoji', 'cortext' ) ],
		context: CONTEXT,
		category: 'action',
		icon: listIconForRecord( record ),
		disabled: ! canChange,
		callback: () =>
			openPrompt( {
				placeholder: __( 'Search emoji', 'cortext' ),
				renderItems: ( { search, close, selectValue } ) => (
					<EmojiChoices
						search={ search }
						selectValue={ selectValue }
						onPick={ ( native ) =>
							run( close, () =>
								actions.setIcon( record, {
									type: 'emoji',
									value: native,
								} )
							)
						}
					/>
				),
			} ),
	} );

	useCommand( {
		name: 'cortext/action/remove-icon',
		label: __( 'Remove icon', 'cortext' ),
		context: CONTEXT,
		category: 'action',
		icon: closeSmall,
		disabled: ! canChange || ! hasIcon,
		callback: ( { close } ) =>
			run( close, () => actions.setIcon( record, null ) ),
	} );

	useCommand( {
		name: 'cortext/action/change-cover',
		label: hasCover
			? __( 'Change cover…', 'cortext' )
			: __( 'Add cover…', 'cortext' ),
		keywords: [ __( 'image', 'cortext' ) ],
		context: CONTEXT,
		category: 'action',
		icon: coverIcon,
		disabled: ! canChange,
		callback: () =>
			openPrompt( {
				placeholder: __( 'Search images', 'cortext' ),
				renderItems: ( { search, close, selectValue } ) => (
					<CoverChoices
						record={ record }
						search={ search }
						selectValue={ selectValue }
						onPick={ ( id ) =>
							run( close, () => actions.setCover( record, id ) )
						}
					/>
				),
			} ),
	} );

	useCommand( {
		name: 'cortext/action/remove-cover',
		label: __( 'Remove cover', 'cortext' ),
		context: CONTEXT,
		category: 'action',
		icon: closeSmall,
		disabled: ! canChange || ! hasCover,
		callback: ( { close } ) =>
			run( close, () => actions.setCover( record, 0 ) ),
	} );

	return null;
}
