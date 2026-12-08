<?php
/**
 * Tests for Cortext\FieldValues\TextValue and the property values it keeps
 * as typed.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Fields\FieldDefaults;
use Cortext\FieldValues\FieldValueStore;
use Cortext\FieldValues\TextValue;
use Cortext\PostType\Document;
use Cortext\PostType\Field;
use WorDBless\BaseTestCase;

final class Test_Text_Value extends BaseTestCase {

	use InMemoryPostsQuery;

	public function set_up(): void {
		parent::set_up();

		( new Document() )->register_post_type();
		( new Field() )->register_post_type();
		$this->install_in_memory_posts_query();
	}

	/**
	 * @dataProvider text_provider
	 */
	public function test_normalize_keeps_what_was_typed( mixed $raw, string $expected ): void {
		$this->assertSame( $expected, TextValue::normalize( $raw ) );
	}

	/**
	 * @return array<string,array{mixed,string}>
	 */
	public static function text_provider(): array {
		return array(
			'percent-encoded url'   => array( 'https://es.wikipedia.org/wiki/Espa%C3%B1a?q=a%20b', 'https://es.wikipedia.org/wiki/Espa%C3%B1a?q=a%20b' ),
			'less-than and percent' => array( 'Temp < 5 y 50%de descuento', 'Temp < 5 y 50%de descuento' ),
			'tags and entities'     => array( '<b>bold</b> &amp; more', '<b>bold</b> &amp; more' ),
			'quotes'                => array( 'Say "hi" it\'s', 'Say "hi" it\'s' ),
			'inner spaces'          => array( 'a  b', 'a  b' ),
			'line breaks and tabs'  => array( "one\r\ntwo\nthree\tfour", 'one two three four' ),
			'control characters'    => array( "a\x07b\x7Fc\u{0085}d", 'a b c d' ),
			'bell'                  => array( "a\x07b", 'a b' ),
			'blank line'            => array( "a\n\nb", 'a b' ),
			'mixed control run'     => array( "a\r\n\t\x07b", 'a b' ),
			'null byte'             => array( "a\0b", 'ab' ),
			'outer whitespace'      => array( "  padded \n", 'padded' ),
			'invalid utf-8'         => array( "bad \xC3\x28", '' ),
			'number'                => array( 42, '42' ),
			'array'                 => array( array( 'a' ), '' ),
			'null'                  => array( null, '' ),
		);
	}

	/**
	 * @dataProvider link_provider
	 */
	public function test_is_link_checks_syntax_only( string $url, bool $expected ): void {
		$this->assertSame( $expected, TextValue::is_link( $url ) );
	}

	/**
	 * @return array<string,array{string,bool}>
	 */
	public static function link_provider(): array {
		return array(
			'public'       => array( 'https://wordpress.org/', true ),
			'localhost'    => array( 'http://localhost:3000/docs', true ),
			'port'         => array( 'https://example.com:8443/x', true ),
			'private ip'   => array( 'http://192.168.1.20/wiki', true ),
			'upper scheme' => array( 'HTTPS://example.com', true ),
			'plain text'   => array( 'abc', false ),
			'empty'        => array( '', false ),
			'no scheme'    => array( 'example.com', false ),
			'no host'      => array( 'https:///path', false ),
			'mailto'       => array( 'mailto:user@example.com', false ),
			'javascript'   => array( 'javascript:alert(1)', false ),
		);
	}

	public function test_link_defaults_reach_rows_as_typed(): void {
		$url    = 'https://es.wikipedia.org/wiki/Espa%C3%B1a?q=a%20b';
		$config = FieldDefaults::normalize(
			array(
				'mode'  => 'value',
				'value' => $url,
			),
			'url'
		);
		$this->assertSame( $url, $config['value'] ?? null );

		$field_id = $this->create_field( 'url' );
		$row_id   = $this->create_row();
		( new FieldValueStore() )->write_value( $row_id, $field_id, 'url', $url );

		$this->assertSame( $url, get_post_meta( $row_id, 'field-' . $field_id, true ) );
	}

	public function test_datetime_text_is_saved_the_same_on_every_path(): void {
		$field_id = $this->create_field( 'datetime' );
		( new Document() )->register_field_meta();
		$by_meta  = $this->create_row();
		$by_store = $this->create_row();

		update_post_meta( $by_meta, 'field-' . $field_id, 'sometime <b>soon</b>' );
		( new FieldValueStore() )->write_value( $by_store, $field_id, 'datetime', 'sometime <b>soon</b>' );

		$this->assertSame( 'sometime <b>soon</b>', get_post_meta( $by_meta, 'field-' . $field_id, true ) );
		$this->assertSame( 'sometime <b>soon</b>', get_post_meta( $by_store, 'field-' . $field_id, true ) );
	}

	/**
	 * @dataProvider typed_option_provider
	 */
	public function test_select_values_match_their_options( string $typed ): void {
		foreach ( array( 'select', 'multiselect' ) as $type ) {
			$field_id = $this->create_field( $type );
			update_post_meta(
				$field_id,
				'options',
				wp_slash(
					(string) wp_json_encode(
						array(
							array(
								'value' => $typed,
								'label' => $typed,
							),
						)
					)
				)
			);
			( new Document() )->register_field_meta();
			$options = FieldDefaults::option_values_for_field( $field_id );
			$this->assertSame( array( $typed ), $options, $type );

			$by_meta = $this->create_row();
			if ( 'multiselect' === $type ) {
				add_post_meta( $by_meta, 'field-' . $field_id, wp_slash( $typed ) );
			} else {
				update_post_meta( $by_meta, 'field-' . $field_id, wp_slash( $typed ) );
			}
			$by_store = $this->create_row();
			( new FieldValueStore() )->write_value( $by_store, $field_id, $type, 'multiselect' === $type ? array( $typed ) : $typed );

			$this->assertContains( get_post_meta( $by_meta, 'field-' . $field_id, true ), $options, $type );
			$this->assertContains( get_post_meta( $by_store, 'field-' . $field_id, true ), $options, $type );
		}
	}

	public function test_store_keeps_backslashes(): void {
		$typed    = 'C:\\temp';
		$store    = new FieldValueStore();
		$select   = $this->create_field( 'select' );
		$multi    = $this->create_field( 'multiselect' );
		$row      = $this->create_row();
		$select_k = 'field-' . $select;

		$store->write_value( $row, $multi, 'multiselect', array( $typed ) );
		// WorDBless strips slashes twice when it creates a key, so the select
		// is checked on a second write, which updates the existing key.
		$store->write_value( $row, $select, 'select', 'first' );
		$store->write_value( $row, $select, 'select', $typed );

		$this->assertSame( array( $typed ), get_post_meta( $row, 'field-' . $multi, false ) );
		$this->assertSame( $typed, get_post_meta( $row, $select_k, true ) );
	}

	/**
	 * @return array<string,array{string}>
	 */
	public static function typed_option_provider(): array {
		return array(
			'percent'   => array( '50%de descuento' ),
			'less-than' => array( 'a < b' ),
			'tags'      => array( '<b>x</b>' ),
		);
	}

	private function create_field( string $type ): int {
		return (int) wp_insert_post(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => ucfirst( $type ),
				'meta_input'  => array( 'type' => $type ),
			)
		);
	}

	private function create_row(): int {
		return (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Row ' . wp_generate_uuid4(),
			)
		);
	}
}
