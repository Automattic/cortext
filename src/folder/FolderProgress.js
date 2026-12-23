import { ProgressBar } from '@wordpress/components';
import { useEffect, useState } from '@wordpress/element';
import { __, _n, sprintf } from '@wordpress/i18n';

import './FolderProgress.scss';

// The desktop app sends this while it writes or reads the documents folder,
// about once a second. `detail` is null once there's nothing left.
export const FOLDER_PROGRESS_EVENT = 'cortext-folder-progress';

// A single edit is written in less. Showing that would only flicker.
const DELAY_MS = 1000;

/**
 * Says how the documents folder is going, at the bottom of the sidebar:
 * writing or reading a large one takes minutes. Nothing without a folder, or
 * when it's up to date.
 *
 * @param {Object}  props
 * @param {boolean} props.collapsed Whether there's only room for the bar.
 */
export default function FolderProgress( { collapsed = false } ) {
	const [ progress, setProgress ] = useState( null );
	const [ isLong, setIsLong ] = useState( false );
	const isWorking = progress !== null;

	useEffect( () => {
		const onProgress = ( event ) => setProgress( event.detail ?? null );
		window.addEventListener( FOLDER_PROGRESS_EVENT, onProgress );
		return () =>
			window.removeEventListener( FOLDER_PROGRESS_EVENT, onProgress );
	}, [] );

	useEffect( () => {
		if ( ! isWorking ) {
			return undefined;
		}
		const timer = setTimeout( () => setIsLong( true ), DELAY_MS );
		return () => {
			clearTimeout( timer );
			setIsLong( false );
		};
	}, [ isWorking ] );

	if ( ! isWorking || ! isLong ) {
		return null;
	}

	const { done, left, doing } = progress;
	const isWriting = doing === 'writing';
	const title = isWriting
		? __( 'Writing your documents to your folder…', 'cortext' )
		: __( 'Reading the files in your folder…', 'cortext' );
	const count = isWriting
		? /* translators: %s: number of documents */
		  _n( '%s document left', '%s documents left', left, 'cortext' )
		: /* translators: %s: number of files */
		  _n( '%s file left', '%s files left', left, 'cortext' );

	return (
		<div className="cortext-folder-progress">
			{ ! collapsed && (
				<p className="cortext-folder-progress__title" role="status">
					{ title }
				</p>
			) }
			<ProgressBar
				className="cortext-folder-progress__bar"
				value={ Math.round( done * 100 ) }
				aria-label={ title }
			/>
			{ ! collapsed && (
				<p className="cortext-folder-progress__details">
					{ sprintf( count, String( left ) ) }
					<br />
					{ __(
						'You can keep working. If you quit, it goes on next time.',
						'cortext'
					) }
				</p>
			) }
		</div>
	);
}
