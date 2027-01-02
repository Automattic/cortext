import { __, _n, sprintf } from '@wordpress/i18n';
import {
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalText as Text,
} from '@wordpress/components';

import { documentCount, documentDetail } from './importReport';

/**
 * One reason something wasn't, or won't be, imported: its heading, then
 * each document it happened to with what it lost and why.
 *
 * @param {Object}   props
 * @param {Object}   props.group          `{ reason, count, documents }`.
 * @param {Function} props.label          `( reason, count )`: the heading.
 * @param {Function} props.causes         `( reason, document )`: the
 *                                        lines saying why.
 * @param {Function} props.detail         `( reason, document )`: what the
 *                                        document lost.
 * @param {Function} props.renderDocument `( document )`: what names the
 *                                        document.
 */
export default function ImportReasonGroup( {
	group,
	label,
	causes: linesOf,
	detail: detailOf = documentDetail,
	renderDocument,
} ) {
	const listed = group.documents.reduce(
		( sum, document ) => sum + documentCount( document ),
		0
	);
	const rest = group.count - listed;

	return (
		<div className="cortext-import-history__reason">
			<Text className="cortext-import-history__reason-label">
				{ label( group.reason, group.count ) }
			</Text>
			<ul className="cortext-import-history__documents">
				{ group.documents.map( ( document ) => {
					const detail = detailOf( group.reason, document );
					const causes = linesOf( group.reason, document );
					return (
						<li key={ document.id }>
							<div className="cortext-import-history__document">
								{ renderDocument( document ) }
								{ detail && (
									<Text
										variant="muted"
										className="cortext-import-history__detail"
									>
										{ detail }
									</Text>
								) }
							</div>
							{ causes.length > 0 && (
								<ul className="cortext-import-history__causes">
									{ causes.map(
										( { text, action }, index ) => (
											<li key={ index }>
												<Text variant="muted">
													{ text }
												</Text>
												{ action && (
													<Text className="cortext-import-history__action">
														{ ' ' + action }
													</Text>
												) }
											</li>
										)
									) }
								</ul>
							) }
						</li>
					);
				} ) }
			</ul>
			{ rest > 0 && (
				<Text variant="muted" className="cortext-import-history__rest">
					{ group.documents.length
						? sprintf(
								/* translators: %d: how many more things the list above leaves out */
								_n(
									'And %d more not listed here.',
									'And %d more not listed here.',
									rest,
									'cortext'
								),
								rest
						  )
						: __(
								'In documents you can’t open from here, like ones in Trash.',
								'cortext'
						  ) }
				</Text>
			) }
		</div>
	);
}
