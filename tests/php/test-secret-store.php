<?php
/**
 * Tests for Cortext\SecretStore.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\SecretStore;
use WorDBless\BaseTestCase;

final class Test_Secret_Store extends BaseTestCase {

	private const OWNER = 7;
	private const OTHER = 8;
	private const META  = 'cortext_secret_notion';

	public function tear_down(): void {
		remove_all_filters( 'salt' );
		delete_user_meta( self::OWNER, self::META );
		delete_user_meta( self::OTHER, self::META );
		parent::tear_down();
	}

	public function test_a_secret_is_stored_encrypted_and_read_back(): void {
		$store = new SecretStore( self::OWNER );

		$this->assertNull( $store->get( 'notion' ) );
		$this->assertTrue( $store->set( 'notion', 'ntn_secret' ) );

		$this->assertSame( 'ntn_secret', $store->get( 'notion' ) );
		$stored = get_user_meta( self::OWNER, self::META, true );
		$this->assertStringNotContainsString( 'ntn_secret', $stored . base64_decode( $stored, true ) ); // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_decode

		$store->delete( 'notion' );
		$this->assertNull( $store->get( 'notion' ) );
	}

	public function test_a_copy_under_another_person_or_name_cannot_be_read(): void {
		( new SecretStore( self::OWNER ) )->set( 'notion', 'ntn_secret' );
		$stored = get_user_meta( self::OWNER, self::META, true );
		update_user_meta( self::OTHER, self::META, $stored );
		update_user_meta( self::OWNER, 'cortext_secret_github', $stored );

		$this->assertNull( ( new SecretStore( self::OTHER ) )->get( 'notion' ) );
		$this->assertNull( ( new SecretStore( self::OWNER ) )->get( 'github' ) );
	}

	public function test_a_secret_cannot_be_read_with_other_salts_and_is_kept(): void {
		$store = new SecretStore( self::OWNER );
		$store->set( 'notion', 'ntn_secret' );

		add_filter( 'salt', static fn( string $salt ): string => 'new' . $salt );
		$this->assertNull( $store->get( 'notion' ) );

		remove_all_filters( 'salt' );
		$this->assertSame( 'ntn_secret', $store->get( 'notion' ) );
	}

	/**
	 * Values the store didn't write, or that were cut short.
	 *
	 * @dataProvider damaged_values
	 *
	 * @param string $value What the meta holds.
	 */
	public function test_a_damaged_value_reads_as_no_secret( string $value ): void {
		update_user_meta( self::OWNER, self::META, $value );

		$this->assertNull( ( new SecretStore( self::OWNER ) )->get( 'notion' ) );
	}

	public static function damaged_values(): array {
		return array(
			'not base64' => array( '¡no!' ),
			'too short'  => array( 'AAAA' ),
			'no tag'     => array( str_repeat( 'AAAA', 9 ) ),
			'zeros'      => array( str_repeat( 'AAAA', 30 ) ),
		);
	}
}
