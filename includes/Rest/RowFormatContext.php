<?php
/**
 * Request-local metadata for row formatting.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Rest;

defined( 'ABSPATH' ) || exit;

use Cortext\Formula\LiveValues;

/**
 * Holds field metadata for one `get_rows()` call. The controller passes this
 * object through the formatter instead of keeping cache state on itself.
 */
final class RowFormatContext {

	/**
	 * Field ID => field type.
	 *
	 * @var array<int, string>
	 */
	public array $field_types = array();

	/**
	 * Relation field ID => relation config.
	 *
	 * @var array<int, array{related_collection_id: int, readable: bool}>
	 */
	public array $relation_field_meta = array();

	/**
	 * Rollup field ID => rollup config.
	 *
	 * @var array<int, array{relation_field_id: int, target_field_id: int, aggregator: string, invalid: bool}>
	 */
	public array $rollup_field_meta = array();

	/**
	 * Whether person values carry avatars. Published pages follow the
	 * `cortext_public_person_mentions` setting, like person mentions.
	 *
	 * @var bool
	 */
	public bool $person_avatars = true;

	/**
	 * Whether guests in person values carry their email. Only people who can
	 * edit the collection see it, so they can save the guest back without
	 * losing it.
	 *
	 * @var bool
	 */
	public bool $guest_emails = false;

	/**
	 * Whether the values are for a public read. Relations and rollups then
	 * leave out the rows the public row list does.
	 *
	 * @var bool
	 */
	public bool $public_view = false;

	/**
	 * Row ID => its listed parent in the collection's hierarchy. Rows at the
	 * top level are left out.
	 *
	 * @var array<int, int>
	 */
	public array $parent_ids = array();

	/**
	 * Row ID => number of listed sub-items. Rows without any are left out.
	 *
	 * @var array<int, int>
	 */
	public array $child_counts = array();

	/**
	 * Calculates volatile formulas for the reader, without storing them. Null
	 * for editor reads that can use the stored values, which refresh first.
	 *
	 * @var LiveValues|null
	 */
	public ?LiveValues $live_formulas = null;
}
