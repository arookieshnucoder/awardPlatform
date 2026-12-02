package wtf.hackhub.infrastructure.persistence.hackathon;

import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import wtf.hackhub.domain.Hackathon;

import java.util.Collection;
import java.util.Optional;
import java.util.UUID;

public interface HackathonRepository extends JpaRepository<Hackathon, UUID> {

	@Query(value = "SELECT legacy_hackathon_id FROM award_events WHERE slug='bdcn-digital-pioneer-2026' AND entry_type='legacy' AND legacy_hackathon_id IS NOT NULL", nativeQuery = true)
	Optional<UUID> findDigitalPioneerCampaignId();

	Page<Hackathon> findByVisibilityAndStatusNotOrderByCreatedAtDesc(Hackathon.Visibility visibility,
			Hackathon.Status status, Pageable pageable);

	Page<Hackathon> findAllByOrderByCreatedAtDesc(Pageable pageable);

	Page<Hackathon> findByStatusOrderByCreatedAtDesc(Hackathon.Status status, Pageable pageable);

	Page<Hackathon> findByOrganizationIdIsNullOrderByCreatedAtDesc(Pageable pageable);

	/**
	 * User-visible listing: returns platform-wide hackathons and hackathons whose
	 * organizationId is in the provided set.
	 */
	@Query("SELECT h FROM Hackathon h WHERE h.organizationId IS NULL OR h.organizationId IN :orgIds ORDER BY h.createdAt DESC")
	Page<Hackathon> findByOrganizationIdInOrderByCreatedAtDesc(@Param("orgIds") Collection<UUID> orgIds,
			Pageable pageable);

	Optional<Hackathon> findByRegistrationKey(String registrationKey);

	boolean existsByRegistrationKey(String registrationKey);

	long countByOrganizationId(UUID organizationId);
}
