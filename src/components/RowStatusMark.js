import { __ } from '@wordpress/i18n';
import { Icon, globe } from '@wordpress/icons';

import {
	isSeenByVisitors,
	rowDifference,
	visibilityLabel,
} from '../documents/publicStatus';
import { isPublicWebAffordancesEnabled } from '../settings';
import './RowStatusMark.scss';

/**
 * Says how visitors see a row, next to its title, when that differs from the
 * collection the table lists.
 *
 * @param {Object} props
 * @param {Object} props.row          Row.
 * @param {number} props.collectionId Collection the table lists.
 */
export default function RowStatusMark( { row, collectionId } ) {
	const difference =
		collectionId && isPublicWebAffordancesEnabled()
			? rowDifference( row, collectionId )
			: null;
	if ( ! difference ) {
		return null;
	}
	const isPublic = isSeenByVisitors( difference );
	const label = visibilityLabel( difference );
	return (
		<span
			className={
				'cortext-row-status' + ( isPublic ? ' is-public' : '' )
			}
			title={ label }
		>
			{ /* The title cell is empty, and the mark isn't its title. */ }
			{ row.title?.raw?.trim() ? null : (
				<span aria-hidden="true">
					{ __( '(untitled)', 'cortext' ) }
				</span>
			) }
			{ isPublic ? <Icon icon={ globe } size={ 16 } /> : null }
			<span className="cortext-row-status__label">{ label }</span>
		</span>
	);
}
