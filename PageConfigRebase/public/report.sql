SELECT *
  FROM (SELECT k.model_id,
               m.name                                   AS page_name,
               m.profiled,
               CASE WHEN EXISTS (SELECT 1 FROM custom_aurena_page cp WHERE cp.page_name = m.name)
                    THEN 'Custom' ELSE 'Standard' END   AS page_type,
               k.scope_id,
               k.data_id,
               NVL(pu.artifact, dr.artifact)            AS artifact,
               CASE
                  WHEN dr.model_id IS NULL                 THEN 'Published'
                  WHEN pu.model_id IS NULL                 THEN 'Draft'
                  WHEN dr.visibility = 'Public'            THEN 'Published'
                  ELSE 'Partly'
               END                                      AS publish_status,
               CASE
                  WHEN bl.model_id IS NULL
                   AND NVL(dbms_lob.getlength(CASE WHEN dr.model_id IS NOT NULL THEN dr.based_on_content ELSE pu.based_on_content END), 0) = 0
                                                                                  THEN 'ConfigAdded'
                  WHEN bl.model_id IS NULL                                        THEN 'NoBaseline'
                  WHEN NVL(dr.based_on_content_hash, pu.based_on_content_hash) = bl.content_hash
                   AND (pu.model_id IS NULL OR dr.model_id IS NULL
                        OR pu.based_on_content_hash = dr.based_on_content_hash)   THEN 'UpToDate'
                  ELSE 'Behind'
               END                                      AS baseline_status,
               RTRIM(
                  CASE WHEN bl.model_id IS NULL
                        AND NVL(dbms_lob.getlength(CASE WHEN dr.model_id IS NOT NULL THEN dr.based_on_content ELSE pu.based_on_content END), 0) > 0
                       THEN 'CORE_REMOVED,' END ||
                  CASE WHEN bl.model_id IS NOT NULL
                        AND NVL(NVL(dr.based_on_content_hash, pu.based_on_content_hash), '#') <> bl.content_hash
                       THEN 'BEHIND,' END ||
                  CASE WHEN dr.model_id IS NOT NULL AND pu.model_id IS NOT NULL
                        AND NVL(pu.based_on_content_hash, '#') <> NVL(dr.based_on_content_hash, '#')
                       THEN 'PUBLISHED_BEHIND,' END ||
                  CASE WHEN dr.visibility = 'Draft' AND pu.model_id IS NOT NULL THEN 'PARTLY,' END ||
                  CASE WHEN dr.model_id IS NOT NULL AND pu.model_id IS NULL
                        AND dr.visibility <> 'Reverted' THEN 'NOT_PUBLISHED,' END ||
                  CASE WHEN dr.visibility = 'Reverted' THEN 'PENDING_REVERT,' END ||
                  CASE WHEN dr.validation_info IS NOT NULL THEN 'VALIDATION_ERROR,' END ||
                  CASE WHEN bl.model_id IS NOT NULL AND NVL(dr.visibility, 'Public') <> 'Reverted'
                        AND NVL(dbms_lob.getlength(CASE WHEN dr.model_id IS NOT NULL THEN dr.based_on_content ELSE pu.based_on_content END), 0) = 0
                       THEN 'NO_BASED_ON,' END
               , ',')                                   AS issue,
               dr.visibility                            AS draft_visibility,
               dr.validation_info,
               bl.layer_no                              AS baseline_layer,
               bl.content_hash                          AS baseline_hash,
               dr.based_on_content_hash                 AS draft_based_on_hash,
               pu.based_on_content_hash                 AS published_based_on_hash,
               dr.content_hash                          AS draft_hash,
               pu.content_hash                          AS published_hash,
               co.content_hash                          AS core_hash,
               dbms_lob.getlength(bl.content)           AS baseline_len,
               dbms_lob.getlength(dr.based_on_content)  AS base_len,
               dbms_lob.getlength(dr.content)           AS draft_len,
               dbms_lob.getlength(pu.content)           AS published_len,
               /* page bundle header (as written by the ACP export) */
               m.description                            AS model_description,
               m.artifact                               AS model_artifact,
               m.kind                                   AS model_kind,
               m.reference                              AS model_reference,
               TO_CHAR(m.version, 'YYYY-MM-DD-HH24.MI.SS') AS model_version,
               /* published data row (as written by the ACP export) */
               pu.objkey                                AS published_objkey,
               pu.name                                  AS published_name,
               pu.line_no                               AS published_line_no,
               pu.visibility                            AS published_visibility,
               pu.reference                             AS published_reference,
               pu.dependencies                          AS published_dependencies,
               /* contents */
               NVL(dr.based_on_content, pu.based_on_content) AS base_content,
               bl.content                                    AS baseline_content,
               NVL(dr.content, pu.content)                   AS draft_content,
               pu.content                                    AS published_content,
               pu.based_on_content                           AS published_base_content
          FROM (SELECT DISTINCT model_id, scope_id, data_id
                  FROM fnd_model_design_data
                 WHERE layer_no IN (2, 90)
                   AND model_id LIKE NVL('&MODEL_ID', '%')
                   AND scope_id LIKE NVL('&SCOPE_ID', '%')
                   AND data_id  LIKE NVL('&DATA_ID',  '%')) k
          JOIN fnd_model_design m
            ON m.model_id = k.model_id
          LEFT JOIN fnd_model_design_data dr
            ON dr.model_id = k.model_id AND dr.scope_id = k.scope_id AND dr.data_id = k.data_id AND dr.layer_no = 90
          LEFT JOIN fnd_model_design_data pu
            ON pu.model_id = k.model_id AND pu.scope_id = k.scope_id AND pu.data_id = k.data_id AND pu.layer_no = 2
          LEFT JOIN fnd_model_design_data co
            ON co.model_id = k.model_id AND co.scope_id = 'global' AND co.data_id = k.data_id AND co.layer_no = 1
          LEFT JOIN fnd_model_design_data bl
            ON bl.model_id = k.model_id AND bl.scope_id = 'global' AND bl.data_id = k.data_id
           AND bl.layer_no = (SELECT MAX(b2.layer_no)
                                FROM fnd_model_design_data b2
                               WHERE b2.model_id = k.model_id
                                 AND b2.scope_id = 'global'
                                 AND b2.data_id  = k.data_id
                                 AND b2.layer_no <= DECODE(k.scope_id, 'global', 1, 79))
       )
 WHERE (NVL(UPPER('&ONLY_ISSUES'), 'N') <> 'Y' OR issue IS NOT NULL)
 ORDER BY model_id, DECODE(scope_id, 'global', 0, 1), scope_id, data_id
/*
 PAGECONFIG_REBASE_HEALTH - page configuration health / rebase input (views only).
 Parameters (LIKE, % = all): MODEL_ID, SCOPE_ID, DATA_ID; ONLY_ISSUES Y/N.
 BASELINE_STATUS ConfigAdded: artifact added by the configuration (no core version, empty based-on) - healthy.
 PAGE_TYPE: Custom pages (CUSTOM_AURENA_PAGE) are reported but not supported by the rebase tool.
 Layers: 1 core, 2 published, 90 draft. Baseline (as Get_Default_Baseline): global -> core (layer 1); other scopes -> highest published global layer up to 79, else core.
*/
