<?php
/**
 * Integration tests for addresses of the media library outside the blocks
 * that show a file: in captions with formats, `srcset`, and URL and text
 * properties.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests\Integration;

// phpcs:disable WordPress.WP.AlternativeFunctions -- Tests work on a real temporary folder.

use Cortext\Markdown\Folder;
use Cortext\Markdown\FolderFiles;
use Cortext\Markdown\FolderSync;
use Cortext\PostType\Field;
use Cortext\PostType\Template;
use Cortext\Templates;

final class Test_Folder_Addresses extends Folder_Move_Test_Case {

	private int $trips = 0;

	private int $link = 0;

	private int $about = 0;

	private int $row = 0;

	/**
	 * A row with a link and a text, in a folder.
	 *
	 * @param string $link  Link.
	 * @param string $about Text.
	 */
	private function with_values( string $link, string $about ): void {
		$this->trips = $this->collection( 'Trips' );
		$this->link  = $this->field( $this->trips, 'Link', 'url' );
		$this->about = $this->field( $this->trips, 'About', 'text' );
		$this->row   = $this->row( $this->trips, 'Lisbon' );
		$this->save(
			$this->row,
			array(
				'field-' . $this->link  => $link,
				'field-' . $this->about => $about,
			)
		);
		$this->start();
	}

	private function value( int $field ): string {
		return (string) get_post_meta( $this->row, 'field-' . $field, true );
	}

	/** Finds the row and its properties again, on another computer. */
	private function find_again(): void {
		$this->row = $this->id( 'Lisbon' );
		foreach ( array( 'link', 'about' ) as $name ) {
			$this->$name = (int) get_posts(
				array(
					'post_type'   => Field::POST_TYPE,
					'post_status' => 'any',
					'title'       => ucfirst( $name ),
					'fields'      => 'ids',
				)
			)[0];
		}
	}

	private function assert_no_conflicts(): void {
		foreach ( $this->documents() as $id ) {
			$this->assertSame( '', (string) get_post_meta( $id, FolderSync::CONFLICT, true ) );
		}
	}

	private static function url( int $id ): string {
		return (string) wp_get_attachment_url( $id );
	}

	public function test_properties_bring_their_files_along(): void {
		$plan  = self::url( $this->upload( 'plan.pdf' ) );
		$tram  = $this->image( 'tram.png', 1200, 900 );
		$small = (string) wp_get_attachment_image_url( $tram, 'medium' );
		$this->with_values( $plan, "The plan ($plan), page {$plan}#page=2, and the tram: $small." );
		$text = $this->read( 'Trips/Lisbon.md' );
		$this->assertStringContainsString( '[plan.pdf](../attachments/plan.pdf)', $text );
		$this->assertStringContainsString( '[plan.pdf](../attachments/plan.pdf#page=2)', $text );
		$this->assertMatchesRegularExpression( '~\[tram\.png\]\(\.\./attachments/tram\.png#300x225\)\.~', $text );
		$this->assertStringNotContainsString( '://', $text );
		$this->assertContains( 'attachments/tram.png', $this->attachments() );
		$about = $this->value( $this->about );

		$this->append( 'Trips/Lisbon.md', 'More.' );
		$this->sync();
		$this->assertSame( $plan, $this->value( $this->link ) );
		$this->assertSame( $about, $this->value( $this->about ) );
		$files = $this->files();
		$here  = wp_get_upload_dir()['baseurl'];

		$this->move();
		$this->find_again();
		$there = self::THERE . '/wp-content/uploads';
		$this->assertSame( str_replace( $here, $there, $plan ), $this->value( $this->link ) );
		$this->assertSame( str_replace( $here, $there, $about ), $this->value( $this->about ) );
		$this->assertSame( $files, $this->files() );
		$this->assert_no_conflicts();
	}

	/** Only addresses of this site's own media library change. */
	public function test_other_addresses_stay(): void {
		$plan = self::url( $this->upload( 'plan.pdf' ) );
		$page = get_permalink( $this->page( 'Plan', 'x' ) );
		$gone = dirname( $plan ) . '/gone.pdf';
		$away = 'https://example.net/wp-content/uploads/' . gmdate( 'Y/m' ) . '/plan.pdf';
		$text = "$page $gone $away [plan.pdf](../attachments/plan.pdf) [the plan](../attachments/plan.pdf)";
		$this->with_values( $page, $text );
		$file = $this->read( 'Trips/Lisbon.md' );
		foreach ( array( $page, $gone, $away ) as $address ) {
			$this->assertStringContainsString( $address, $file );
		}
		// What was typed as text stays text.
		$this->append( 'Trips/Lisbon.md', 'More.' );
		$this->sync();
		$this->assertSame( $text, $this->value( $this->about ) );
		$this->assertSame( $page, $this->value( $this->link ) );
	}

	public function test_a_link_typed_in_the_file_finds_its_file(): void {
		$this->with_values( 'https://example.org/', 'x' );
		$this->bring( 'attachments/map.pdf' );
		$this->put( 'Trips/Lisbon.md', str_replace( array( 'https://example.org/', 'About: x' ), array( '[The map](../attachments/map.pdf)', 'About: "See [the map](../attachments/map.pdf)"' ), $this->read( 'Trips/Lisbon.md' ) ) );
		$this->sync();
		$this->assertStringEndsWith( '/map.pdf', $this->value( $this->link ) );
		$this->assertStringStartsWith( 'http', $this->value( $this->link ) );
		$this->assertSame( 'See [the map](../attachments/map.pdf)', $this->value( $this->about ) );
		$this->edit( $this->row, 'Other text.' );
		$this->assertStringContainsString( '[The map](../attachments/map.pdf)', $this->read( 'Trips/Lisbon.md' ) );
	}

	/** A file nobody but a property names is used like any other. */
	public function test_a_file_only_a_property_names_is_in_use(): void {
		$plan = $this->upload( 'plan.pdf' );
		$was  = self::url( $plan );
		$this->with_values( $was, "See $was" );
		$this->assertFalse( wp_delete_attachment( $plan, true ) );

		// Edited outside, the properties have the new one.
		$this->bring( 'attachments/plan.pdf', '', '', 7 );
		$this->sync();
		$now = self::url( $plan );
		$this->assertNotSame( $was, $now );
		$this->assertSame( $now, $this->value( $this->link ) );
		$this->assertSame( "See $now", $this->value( $this->about ) );

		rename( $this->root . '/attachments/plan.pdf', $this->root . '/attachments/route.pdf' );
		$this->sync();
		$this->sync();
		$this->assertStringContainsString( '../attachments/route.pdf', $this->read( 'Trips/Lisbon.md' ) );
		$this->assertSame( $now, $this->value( $this->link ) );
		$this->assert_no_conflicts();
	}

	/** Someone else's file isn't copied because a property names it. */
	public function test_a_file_of_a_document_the_owner_cannot_open_stays_out(): void {
		$other  = $this->user( 'other', '', 'author' );
		$hidden = $this->page( 'Hidden', 'x' );
		$plan   = $this->upload( 'secret.pdf', $hidden );
		$owner  = $this->user( 'owner', '', 'author' );
		$url    = self::url( $plan );
		$trips  = $this->collection( 'Trips' );
		$link   = $this->field( $trips, 'Link', 'url' );
		$row    = $this->row( $trips, 'Lisbon' );
		$this->save( $row, array( 'field-' . $link => $url ) );
		Folder::paused(
			static function () use ( $trips, $row, $owner, $hidden, $other ): void {
				foreach ( array( $trips, $row ) as $id ) {
					wp_update_post(
						array(
							'ID'          => $id,
							'post_author' => $owner,
						)
					);
				}
				wp_update_post(
					array(
						'ID'          => $hidden,
						'post_author' => $other,
					)
				);
			}
		);
		wp_set_current_user( $owner );
		Folder::choose( $this->root, $owner );
		( new FolderSync() )->start( true );
		Folder::flush();
		$this->assertStringContainsString( $url, $this->read( 'Trips/Lisbon.md' ) );
		$this->assertSame( array(), $this->attachments() );
	}

	/**
	 * Captions with a link to a file.
	 *
	 * @return array<string,array{0:string}>
	 */
	public static function captions(): array {
		$caption = '<figcaption class="wp-element-caption">See <a href="{plan.pdf}">the <strong>plan</strong></a></figcaption>';
		$image   = '<!-- wp:image {"id":{tram.png:id},"sizeSlug":"full","linkDestination":"none"} --><figure class="wp-block-image size-full"><img src="{tram.png}" alt="" class="wp-image-{tram.png:id}"/>%s</figure><!-- /wp:image -->';
		return array(
			'image'   => array( sprintf( $image, $caption ) ),
			'audio'   => array( '<!-- wp:audio {"id":{fado.mp3:id}} --><figure class="wp-block-audio"><audio controls src="{fado.mp3}"></audio>' . $caption . '</figure><!-- /wp:audio -->' ),
			'gallery' => array( '<!-- wp:gallery {"linkTo":"none"} --><figure class="wp-block-gallery has-nested-images columns-default is-cropped">' . sprintf( $image, '' ) . str_replace( 'wp-element-caption', 'blocks-gallery-caption wp-element-caption', $caption ) . '</figure><!-- /wp:gallery -->' ),
		);
	}

	/**
	 * A caption's link goes along, and the file isn't kept as raw blocks.
	 *
	 * @dataProvider captions
	 *
	 * @param string $block Block.
	 */
	public function test_a_caption_brings_its_file_along( string $block ): void {
		$content = $this->fill( $block );
		$id      = $this->page( 'Trip', 'x' );
		$this->set_content( $id, $content );
		$this->start();
		$text = $this->read( 'Trip.md' );
		$this->assertStringNotContainsString( '://', $text );
		$this->assertStringNotContainsString( '```', $text );
		$this->assertContains( 'attachments/plan.pdf', $this->attachments() );
		$files = $this->files();

		$this->move();
		$now = (string) get_post( $this->id( 'Trip' ) )->post_content;
		$this->assertMatchesRegularExpression( '~<a href="' . preg_quote( self::THERE, '~' ) . '/wp-content/uploads/[^"]+/plan\.pdf">the <strong>plan</strong></a>~', $now );
		$this->assertSame( $files, $this->files() );
	}

	public function test_each_size_in_a_srcset_is_a_path(): void {
		$tram = $this->image( 'tram.png', 1200, 900 );
		$full = self::url( $tram );
		$size = (string) wp_get_attachment_image_url( $tram, 'medium' );
		$html = '<img src="' . $full . '" srcset="' . $size . ' 300w, ' . $full . ' 1200w, https://example.org/a.png 2x" alt=""/>';
		$this->start();
		$links = new \Cortext\Markdown\Links( new \Cortext\Markdown\FolderPaths(), 'Trips/Trip.md' );
		$out   = $links->files_out( $html );
		$this->assertStringContainsString( 'srcset="../attachments/tram.png#300x225 300w, ../attachments/tram.png 1200w, https://example.org/a.png 2x"', $out );
		$this->assertSame( $html, $links->files_in( $out ) );
	}

	public function test_a_template_brings_the_files_of_its_values(): void {
		$plan = self::url( $this->upload( 'plan.pdf' ) );
		$this->with_values( '', '' );
		( new Templates() )->create(
			array(
				'kind'          => Templates::KIND_ROW,
				'collection_id' => $this->trips,
				'title'         => 'City',
				'field_values'  => array(
					'field-' . $this->link  => $plan,
					'field-' . $this->about => "See $plan.",
				),
			)
		);
		Folder::flush();
		$files = $this->files();
		$this->assertStringNotContainsString( '://', $files['Trips/.templates/City.md'] );

		$this->move();
		$this->find_again();
		$id     = (int) get_posts(
			array(
				'post_type'   => Template::POST_TYPE,
				'post_status' => 'any',
				'fields'      => 'ids',
			)
		)[0];
		$values = (array) get_post_meta( $id, Template::META_FIELD_VALUES, true );
		$there  = str_replace( home_url(), self::THERE, $plan );
		$this->assertStringStartsWith( self::THERE, $values[ 'field-' . $this->link ] );
		$this->assertSame( 'See ' . $values[ 'field-' . $this->link ] . '.', $values[ 'field-' . $this->about ] );
		$this->assertSame( $files, $this->files() );
		$this->assertGreaterThan( 0, FolderFiles::of_url( $there ) );

		// Edited outside, a template's values change with it.
		$this->bring( 'attachments/plan.pdf', '', '', 7 );
		$this->sync();
		$now = get_post_meta( $id, Template::META_FIELD_VALUES, true )[ 'field-' . $this->link ];
		$this->assertNotSame( $values[ 'field-' . $this->link ], $now );
		$this->assertGreaterThan( 0, FolderFiles::of_url( $now ) );
	}

	/** A folder from before gets the paths by itself. */
	public function test_files_from_before_get_the_paths(): void {
		$plan = self::url( $this->upload( 'plan.pdf' ) );
		$this->with_values( $plan, "See $plan" );
		$path = 'Trips/Lisbon.md';
		$text = $this->read( $path );
		$link = '[' . basename( $plan ) . '](../attachments/' . basename( $plan ) . ')';
		$old  = str_replace( array( '"' . $link . '"', $link ), $plan, $text );
		$this->assertStringNotContainsString( $link, $old );
		$this->put( $path, $old );
		update_post_meta( $this->row, FolderSync::FILE_HASH, sha1( $old ) );
		update_option( 'cortext_markdown_folder_format', 4, false );
		$this->sync();
		$this->assertSame( $text, $this->read( $path ) );
		$this->assertStringNotContainsString( '://', $this->read( $path ) );
		$this->assert_no_conflicts();
	}
}
