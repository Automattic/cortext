// The document overview in the canvas's left panel, where the inserter also
// opens: the block tree and the heading outline, in Gutenberg's tabbed
// sidebar. The editor store keeps the two panels exclusive, as in Gutenberg.
//
// Keep Gutenberg's class names so its list view sidebar styles apply here too.
import {
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalListView as ListView,
	privateApis as blockEditorPrivateApis,
} from '@wordpress/block-editor';
import {
	Disabled,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalText as Text,
} from '@wordpress/components';
import { useDispatch } from '@wordpress/data';
import {
	CharacterCount,
	DocumentOutline,
	TimeToRead,
	WordCount,
	store as editorStore,
} from '@wordpress/editor';
import { useCallback, useEffect, useRef, useState } from '@wordpress/element';
import { __ } from '@wordpress/i18n';
import { ESCAPE } from '@wordpress/keycodes';

import useCanvasDropPreview from '../hooks/useCanvasDropPreview';
import { unlock } from '../lock-unlock';

const { TabbedSidebar } = unlock( blockEditorPrivateApis );

const LIST_VIEW = 'list-view';
const OUTLINE = 'outline';

// Outline entries are #block-… links that select the heading on click.
// Following the hash would add a history entry and a popstate the router
// listens to, so only the selection runs.
function keepOutlineLinksInPlace( event ) {
	if ( event.target.closest( 'a[href^="#block-"]' ) ) {
		event.preventDefault();
	}
}

function Outline() {
	return (
		<div
			className="editor-list-view-sidebar__list-view-container"
			onClickCapture={ keepOutlineLinksInPlace }
		>
			<div className="editor-list-view-sidebar__outline">
				<div>
					<Text>{ __( 'Characters:', 'cortext' ) }</Text>
					<Text>
						<CharacterCount />
					</Text>
				</div>
				<div>
					<Text>{ __( 'Words:', 'cortext' ) }</Text>
					<WordCount />
				</div>
				<div>
					<Text>{ __( 'Time to read:', 'cortext' ) }</Text>
					<TimeToRead />
				</div>
			</div>
			<DocumentOutline />
		</div>
	);
}

/**
 * @param {Object}  props
 * @param {boolean} props.isLocked A read-only document can't move or delete
 *                                 blocks from the tree. The outline only
 *                                 navigates and stays usable.
 */
export default function CortextListViewSidebar( { isLocked = false } ) {
	const { setIsListViewOpened } = useDispatch( editorStore );
	const tabListRef = useRef();
	const [ tab, setTab ] = useState( LIST_VIEW );
	const treeRef = useCanvasDropPreview();

	// Like Gutenberg's overview: opening it moves focus in, and closing it
	// from inside hands focus back to the button that opens it.
	useEffect( () => {
		tabListRef.current?.querySelector( '[aria-selected="true"]' )?.focus();
	}, [] );
	const close = useCallback( () => {
		const toggle = tabListRef.current?.ownerDocument.querySelector(
			'.cortext-document-actions__list-view'
		);
		setIsListViewOpened( false );
		toggle?.focus();
	}, [ setIsListViewOpened ] );
	const onKeyDown = useCallback(
		( event ) => {
			if ( event.keyCode === ESCAPE && ! event.defaultPrevented ) {
				event.preventDefault();
				close();
			}
		},
		[ close ]
	);

	return (
		// eslint-disable-next-line jsx-a11y/no-static-element-interactions
		<div
			className="editor-list-view-sidebar cortext-list-view-sidebar"
			onKeyDown={ onKeyDown }
		>
			<TabbedSidebar
				ref={ tabListRef }
				tabs={ [
					{
						name: LIST_VIEW,
						title: __( 'List View', 'cortext' ),
						panel: (
							<div className="editor-list-view-sidebar__list-view-container">
								<div
									className="editor-list-view-sidebar__list-view-panel-content"
									ref={ treeRef }
								>
									<Disabled isDisabled={ isLocked }>
										<ListView />
									</Disabled>
								</div>
							</div>
						),
					},
					{
						name: OUTLINE,
						title: __( 'Outline', 'cortext' ),
						panel: <Outline />,
					},
				] }
				onClose={ close }
				onSelect={ setTab }
				defaultTabId={ LIST_VIEW }
				selectedTab={ tab }
				closeButtonLabel={ __( 'Close', 'cortext' ) }
			/>
		</div>
	);
}
