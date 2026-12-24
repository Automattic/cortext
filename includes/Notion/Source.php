<?php
/**
 * Where an import reads Notion content from.
 *
 * The import runs the same phases whether its content comes from Notion's
 * API or from an export file. Each read answers in the shape Notion's API
 * returns, so the importer maps both the same way.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Notion;

defined( 'ABSPATH' ) || exit;

use WP_Error;

interface Source {

	/**
	 * A page, or a row of a data source.
	 *
	 * @param string $page_id Page id.
	 * @return array|WP_Error Notion page object.
	 */
	public function page( string $page_id );

	/**
	 * A data source, with its properties.
	 *
	 * @param string $data_source_id Data source id.
	 * @return array|WP_Error Notion data source object.
	 */
	public function data_source( string $data_source_id );

	/**
	 * A database, with its data sources, icon and cover.
	 *
	 * @param string $database_id Database id.
	 * @return array|WP_Error Notion database object.
	 */
	public function database( string $database_id );

	/**
	 * One page of a data source's rows.
	 *
	 * @param string      $data_source_id Data source id.
	 * @param int         $page_size      Rows to return at most.
	 * @param string|null $cursor         `next_cursor` from the previous page.
	 * @return array|WP_Error `{ results, has_more, next_cursor }`.
	 */
	public function query( string $data_source_id, int $page_size, ?string $cursor = null );

	/**
	 * One page of a block's children (a page is a block too).
	 *
	 * @param string      $block_id Block or page id.
	 * @param string|null $cursor   `next_cursor` from the previous page.
	 * @return array|WP_Error `{ results, has_more, next_cursor }`.
	 */
	public function children( string $block_id, ?string $cursor = null );

	/**
	 * One page of a page property's items. Rows list at most 25 relation
	 * targets; this pages through the rest.
	 *
	 * @param string      $page_id     Page id.
	 * @param string      $property_id Property id, as Notion sends it.
	 * @param string|null $cursor      `next_cursor` from the previous page.
	 * @return array|WP_Error `{ results, has_more, next_cursor }`.
	 */
	public function property_items( string $page_id, string $property_id, ?string $cursor = null );

	/**
	 * One page of a data source's templates, which are pages of their own.
	 *
	 * @param string      $data_source_id Data source id.
	 * @param string|null $cursor         `next_cursor` from the previous page.
	 * @return array|WP_Error `{ templates, has_more, next_cursor }`, each
	 *                        template `{ id, name, is_default }`.
	 */
	public function templates( string $data_source_id, ?string $cursor = null );

	/**
	 * One page of a database's views, in tab order.
	 *
	 * @param string      $database_id Database id.
	 * @param string|null $cursor      `next_cursor` from the previous page.
	 * @param int         $page_size   Views to return at most.
	 * @return array|WP_Error `{ results, has_more, next_cursor }`, each result
	 *                        with an `id`.
	 */
	public function views( string $database_id, ?string $cursor = null, int $page_size = 100 );

	/**
	 * A view, with its layout, filters and sorts.
	 *
	 * @param string $view_id View id.
	 * @return array|WP_Error Notion view object.
	 */
	public function view( string $view_id );
}
