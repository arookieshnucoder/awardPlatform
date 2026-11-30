package wtf.hackhub.infrastructure.persistence.idea;

import org.springframework.data.jpa.repository.JpaRepository;
import wtf.hackhub.domain.VotingParticipant;

import java.util.List;

/**
 * 查询 BD 员工名单的持久化接口。
 */
public interface VotingParticipantRepository extends JpaRepository<VotingParticipant, String> {

	/**
	 * 用规范化姓名查出名单上的所有候选人。调用方负责判断是否唯一。
	 *
	 * @param normalizedName 供员工名单匹配的规范化姓名
	 * @return 匹配的员工记录
	 */
	List<VotingParticipant> findAllByNormalizedName(String normalizedName);

	/**
	 * 用审批目录的显示名和组织单元作补充匹配。
	 *
	 * @param displayName 员工名单中的显示姓名
	 * @param organizationalUnit 员工所属的组织单元
	 * @return 满足两个条件的员工候选
	 */
	List<VotingParticipant> findAllByDisplayNameAndOrganizationalUnit(String displayName, String organizationalUnit);
}
