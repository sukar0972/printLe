package io.printle.job;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import jakarta.persistence.LockModeType;
import java.util.List;
import java.util.UUID;
import java.util.Collection;
import java.time.Instant;
import java.util.Optional;

public interface PrintJobRepository extends JpaRepository<PrintJob, UUID> {
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select j from PrintJob j where j.id = :id")
    Optional<PrintJob> findByIdForUpdate(@Param("id") UUID id);
    List<PrintJob> findAllByOwnerIdOrderByCreatedAtDesc(UUID ownerId);
    List<PrintJob> findAllByIppJobIdIsNotNullAndStatusIn(Collection<JobStatus> statuses);
    @Query("select j.id from PrintJob j where j.status = :status and j.expiresAt <= :cutoff")
    List<UUID> findExpiredIds(@Param("status") JobStatus status, @Param("cutoff") Instant cutoff);
    List<PrintJob> findAllByStatusInAndCompletedAtLessThan(Collection<JobStatus> statuses, Instant cutoff);
    @org.springframework.data.jpa.repository.Query("select j.id from PrintJob j where j.status in :statuses and j.completedAt < :cutoff")
    List<UUID> findIdsByStatusInAndCompletedAtLessThan(@org.springframework.data.repository.query.Param("statuses") Collection<JobStatus> statuses, @org.springframework.data.repository.query.Param("cutoff") Instant cutoff);
    List<PrintJob> findAllByStatusOrderByCompletedAtDesc(JobStatus status);
    /** Completed jobs for reports in one query, without loading each job's owner and printer separately. */
    @org.springframework.data.jpa.repository.Query("""
        select new io.printle.job.ReportController$JobCostView(j.id, j.completedAt, o.email, p.name, j.pages * j.copies,
            j.colorMode, coalesce(j.estimatedCost, 0bd), j.costRateVersion)
        from PrintJob j join j.owner o left join j.printer p
        where j.status = io.printle.job.JobStatus.COMPLETED order by j.completedAt desc""")
    List<ReportController.JobCostView> completedCosts();
}
