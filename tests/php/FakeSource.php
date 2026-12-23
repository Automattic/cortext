<?php
/**
 * A synced collection source for tests.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Sources\Source;
use WP_Error;

/**
 * A source that serves rows from memory, a page at a time.
 */
final class FakeSource implements Source {

	/**
	 * Rows by id.
	 *
	 * @var array<string,array>
	 */
	public array $rows = array();

	public int $page_size = 2;

	public bool $connected = true;

	public ?WP_Error $fail = null;

	/**
	 * Cursors `fetch` was first called with.
	 *
	 * @var array[]
	 */
	public array $starts = array();

	public function name(): string {
		return 'Fake';
	}

	public function check( array $config, int $user_id ): array|WP_Error {
		if ( '' === (string) ( $config['name'] ?? '' ) ) {
			return new WP_Error( 'fake_name', 'Name it.', array( 'status' => 400 ) );
		}
		return array( 'name' => (string) $config['name'] );
	}

	public function can_sync( array $config, int $user_id ): bool {
		return $this->connected;
	}

	public function label( array $config ): string {
		return 'Fake ' . $config['name'];
	}

	public function url( array $config ): string {
		return 'https://example.com/' . $config['name'];
	}

	public function stale_after(): int {
		return 300;
	}

	public function schema( array $config ): array {
		return array(
			array(
				'key'     => 'state',
				'name'    => 'State',
				'type'    => 'select',
				'options' => array(
					array(
						'value' => 'Open',
						'color' => 'green',
					),
					array(
						'value' => 'Closed',
						'color' => 'purple',
					),
				),
			),
			array(
				'key'  => 'labels',
				'name' => 'Labels',
				'type' => 'multiselect',
			),
			array(
				'key'  => 'number',
				'name' => 'Number',
				'type' => 'number',
			),
		);
	}

	public function views( array $config ): array {
		return array();
	}

	public function is_private( array $config ): bool {
		return ! empty( $config['private'] );
	}

	public function row_key( string $url ): ?string {
		return str_starts_with( $url, 'https://example.com/' ) ? $url : null;
	}

	public function fetch( array $config, int $user_id, array $cursor ): array|WP_Error {
		if ( null !== $this->fail ) {
			return $this->fail;
		}
		if ( ! isset( $cursor['offset'] ) ) {
			$this->starts[] = $cursor;
		}
		$offset = (int) ( $cursor['offset'] ?? 0 );
		$rows   = array_slice( array_values( $this->rows ), $offset, $this->page_size );
		$next   = $offset + $this->page_size;
		$labels = array();
		foreach ( $rows as $row ) {
			foreach ( (array) ( $row['values']['labels'] ?? array() ) as $label ) {
				$labels[] = array(
					'value' => $label,
					'color' => 'red',
				);
			}
		}
		return array(
			'rows'     => $rows,
			'options'  => array( 'labels' => $labels ),
			'cursor'   => $next < count( $this->rows ) ? array_merge( $cursor, array( 'offset' => $next ) ) : null,
			'complete' => true,
		);
	}

	public function add( string $id, string $title, array $values = array(), ?string $content = null ): void {
		$this->rows[ $id ] = array(
			'id'          => $id,
			'title'       => $title,
			'values'      => $values,
			'edited_time' => '2026-12-01T00:00:00Z',
		) + ( null === $content ? array() : array( 'content' => $content ) );
	}
}
